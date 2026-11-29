import React, { useEffect, useState } from 'react';
import { Check, CreditCard, Landmark, ShieldCheck } from 'lucide-react';
import {
  BillingCycle,
  FinancingContract,
  InvoiceRecord,
  PlanTier,
  SubscriptionPlan,
  UserAccount,
} from '../types';
import { api, EmiPreviewResponse } from '../utils/api';

interface PlansAndFinanceViewProps {
  plans: SubscriptionPlan[];
  user: UserAccount | null;
  token: string | null;
  invoices: InvoiceRecord[];
  financingContracts: FinancingContract[];
  initialSelectedPlan?: PlanTier;
  onRequireAuth: () => void;
  onBillingUpdated: () => Promise<void>;
}

export const PlansAndFinanceView: React.FC<PlansAndFinanceViewProps> = ({
  plans,
  user,
  token,
  invoices,
  financingContracts,
  initialSelectedPlan = 'premier',
  onRequireAuth,
  onBillingUpdated,
}) => {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [selectedPlanId, setSelectedPlanId] = useState<PlanTier>(initialSelectedPlan);
  const [paymentMode, setPaymentMode] = useState<'card' | 'upi' | 'emi'>('emi');

  // Card & UPI form state
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvc, setCardCvc] = useState('');
  const [upiId, setUpiId] = useState('');

  // EMI financing controls
  const [termMonths, setTermMonths] = useState<3 | 6 | 12>(6);
  const [downPaymentUsd, setDownPaymentUsd] = useState<number>(28);
  const [emiPreview, setEmiPreview] = useState<EmiPreviewResponse | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [payingContractId, setPayingContractId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const safePlans = Array.isArray(plans) ? plans : [];
  const selectedPlan =
    safePlans.find((p) => p.id === selectedPlanId) || safePlans[safePlans.length - 1];

  useEffect(() => {
    if (initialSelectedPlan && initialSelectedPlan !== 'free') {
      setSelectedPlanId(initialSelectedPlan);
    }
  }, [initialSelectedPlan]);

  useEffect(() => {
    if (!selectedPlan || !selectedPlan.emiEligible) {
      setEmiPreview(null);
      return;
    }
    const maxDown = Math.floor(selectedPlan.annualPriceUsd * 0.5);
    const clampedDown = Math.min(downPaymentUsd, maxDown);
    if (clampedDown !== downPaymentUsd) {
      setDownPaymentUsd(clampedDown);
    }
    let active = true;
    api
      .previewEmi({
        planId: selectedPlan.id,
        downPaymentUsd: clampedDown,
        termMonths,
      })
      .then((res) => {
        if (active) setEmiPreview(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedPlan, downPaymentUsd, termMonths]);

  const fillTestVisa = () => {
    setCardNumber('4242 4242 4242 4242');
    setCardExpiry('12/29');
    setCardCvc('424');
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    setFeedback(null);
    setSubmitting(true);
    try {
      if (selectedPlan.id === 'free') {
        await api.checkout(token, {
          checkoutType: 'subscription',
          planId: 'free',
          billingCycle: 'monthly',
          paymentMethod: 'upi',
          upiId: 'free@meridian',
        });
        await onBillingUpdated();
        setFeedback({ type: 'ok', text: 'Switched to Free Ad-Supported plan.' });
      } else if (paymentMode === 'emi') {
        const res = await api.originateEmi(token, {
          planId: selectedPlan.id,
          downPaymentUsd,
          termMonths,
          paymentMethod: cardNumber.trim() ? 'card' : 'upi',
          cardNumber,
          cardExpiry,
          cardCvc,
          upiId: cardNumber.trim() ? undefined : upiId,
        });
        await onBillingUpdated();
        setFeedback({
          type: 'ok',
          text: `Activated ${selectedPlan.name} with ${res.contract.termMonths}-month EMI ($${res.contract.monthlyInstallmentUsd.toFixed(2)}/mo at ${res.contract.aprPercent}% APR).`,
        });
      } else {
        await api.checkout(token, {
          checkoutType: 'subscription',
          planId: selectedPlan.id,
          billingCycle,
          paymentMethod: paymentMode,
          cardNumber,
          cardExpiry,
          cardCvc,
          upiId,
        });
        await onBillingUpdated();
        setFeedback({
          type: 'ok',
          text: `Payment settled and ${selectedPlan.name} activated immediately.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Checkout failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePayInstallment = async (contractId: string) => {
    if (!token) return;
    setPayingContractId(contractId);
    setFeedback(null);
    try {
      const res = await api.payEmiInstallment(token, contractId);
      await onBillingUpdated();
      setFeedback({
        type: 'ok',
        text: `Settled installment (${res.invoice.referenceCode}). Remaining principal: $${res.contract.remainingBalanceUsd.toFixed(2)}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Installment payment failed.',
      });
    } finally {
      setPayingContractId(null);
    }
  };

  return (
    <div className="space-y-12">
      {/* Header & Billing Cadence Switch */}
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            Subscription Plans & EMI Financing
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            Choose free ad-supported streaming, direct monthly/annual billing, or split an annual membership into scheduled monthly installments.
          </p>
        </div>

        <div className="inline-flex self-start rounded-lg border border-slate-800 bg-[#12161F] p-1">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              billingCycle === 'monthly'
                ? 'bg-slate-100 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('annual')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              billingCycle === 'annual'
                ? 'bg-slate-100 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Annual · Save 20%
          </button>
        </div>
      </div>

      {/* Tier Grid */}
      <div className="grid gap-5 lg:grid-cols-3">
        {plans.map((plan) => {
          const isCurrent = user?.planId === plan.id;
          const isSelected = selectedPlanId === plan.id;
          const displayPrice =
            billingCycle === 'annual' ? plan.annualPriceUsd : plan.monthlyPriceUsd;
          const cadenceLabel =
            plan.monthlyPriceUsd === 0
              ? 'Free forever'
              : billingCycle === 'annual'
                ? '/ year'
                : '/ month';

          return (
            <div
              key={plan.id}
              className={`flex flex-col justify-between rounded-xl border p-6 transition-colors ${
                isSelected
                  ? 'border-amber-500/80 bg-[#141923]'
                  : 'border-slate-800 bg-[#10131A] hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                  <span>{plan.audienceLabel}</span>
                  {isCurrent && (
                    <span className="font-mono-tabular text-amber-400">
                      Current Plan
                    </span>
                  )}
                </div>

                <h3 className="mt-2 font-display text-xl font-semibold text-white">
                  {plan.name}
                </h3>
                <p className="mt-1.5 text-sm text-slate-400">{plan.tagline}</p>

                <div className="mt-5 flex items-baseline gap-2">
                  <span className="font-display text-3xl font-bold tabular-nums text-white">
                    ${displayPrice}
                  </span>
                  <span className="text-xs text-slate-400">{cadenceLabel}</span>
                </div>

                <div className="mt-5 space-y-2 border-t border-slate-800 pt-4 text-xs text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Simultaneous Streams</span>
                    <span className="font-mono-tabular font-medium text-white">
                      {plan.maxConcurrentStreams}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Max Video Quality</span>
                    <span className="font-medium text-white">{plan.maxResolution}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Finance Briefings</span>
                    <span className="font-medium text-white">{plan.financeAccess}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">EMI Financing</span>
                    <span className="font-medium text-white">
                      {plan.emiEligible ? '3 / 6 / 12 mo' : 'N/A'}
                    </span>
                  </div>
                </div>

                <ul className="mt-4 space-y-2 border-t border-slate-800/80 pt-4 text-xs text-slate-300">
                  {plan.highlights.map((h) => (
                    <li key={h} className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedPlanId(plan.id);
                  if (!plan.emiEligible && paymentMode === 'emi') {
                    setPaymentMode('card');
                  }
                }}
                className={`mt-6 w-full rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                    : 'border border-slate-700 bg-[#0B0D11] text-slate-200 hover:border-slate-500'
                }`}
              >
                {isSelected ? `Selected · ${plan.name}` : `Select ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Payment Gateway & EMI Financing Workbench */}
      {selectedPlan && (
        <div className="grid gap-8 rounded-xl border border-slate-800 bg-[#10131A] p-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-5">
            <div>
              <div className="text-xs font-medium text-amber-400">
                Payment Gateway & Credit Underwriting
              </div>
              <h3 className="mt-1 font-display text-xl font-semibold text-white">
                Checkout · {selectedPlan.name}
              </h3>
              <p className="mt-1 text-sm text-slate-400">
                {selectedPlan.id === 'free'
                  ? 'Zero-cost access with 1 concurrent 720p stream.'
                  : 'Pay upfront via Card or UPI, or split the annual membership into scheduled monthly payments.'}
              </p>
            </div>

            {selectedPlan.id !== 'free' && (
              <>
                <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-[#0B0D11] p-1">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('card')}
                    className={`rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      paymentMode === 'card'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Card
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('upi')}
                    className={`rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      paymentMode === 'upi'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    UPI / Bank
                  </button>
                  <button
                    type="button"
                    disabled={!selectedPlan.emiEligible}
                    onClick={() => setPaymentMode('emi')}
                    className={`rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      paymentMode === 'emi'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    EMI Financing
                  </button>
                </div>

                {paymentMode === 'emi' && (
                  <div className="space-y-4 rounded-lg border border-slate-800 bg-[#0B0D11] p-4">
                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Installment Term</span>
                        <span className="font-mono-tabular text-amber-400">
                          {termMonths === 3
                            ? '0% APR Promo'
                            : termMonths === 6
                              ? '4.9% APR'
                              : '7.9% APR'}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {([3, 6, 12] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setTermMonths(t)}
                            className={`rounded-md border py-2 text-xs font-mono-tabular transition-colors whitespace-nowrap shrink-0 ${
                              termMonths === t
                                ? 'border-amber-500 bg-amber-500/15 text-amber-200 font-semibold'
                                : 'border-slate-800 text-slate-400 hover:border-slate-700'
                            }`}
                          >
                            {t} months
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Down Payment Today</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          ${downPaymentUsd.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.floor(selectedPlan.annualPriceUsd * 0.5)}
                        step={2}
                        value={downPaymentUsd}
                        onChange={(e) => setDownPaymentUsd(Number(e.target.value))}
                        className="mt-2 w-full cursor-pointer accent-amber-500"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <form onSubmit={handleCheckoutSubmit} className="space-y-4">
              {selectedPlan.id !== 'free' && (
                <>
                  {(paymentMode === 'card' || paymentMode === 'emi') && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-slate-300">
                          {paymentMode === 'emi'
                            ? 'Card for Down Payment & Auto-Debit'
                            : 'Card Number'}
                        </label>
                        <button
                          type="button"
                          onClick={fillTestVisa}
                          className="text-xs font-medium text-amber-400 hover:text-amber-300"
                        >
                          Fill Luhn Test Card
                        </button>
                      </div>
                      <input
                        type="text"
                        value={cardNumber}
                        onChange={(e) => setCardNumber(e.target.value)}
                        placeholder="4242 4242 4242 4242"
                        className="w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 font-mono-tabular text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <input
                          type="text"
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(e.target.value)}
                          placeholder="MM/YY"
                          className="w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 font-mono-tabular text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                        />
                        <input
                          type="text"
                          value={cardCvc}
                          onChange={(e) => setCardCvc(e.target.value)}
                          placeholder="CVC"
                          className="w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 font-mono-tabular text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {paymentMode === 'upi' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        UPI / Instant Bank VPA
                      </label>
                      <input
                        type="text"
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="aarav@okhdfcbank"
                        className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  )}
                </>
              )}

              {feedback && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                    feedback.type === 'ok'
                      ? 'border-emerald-800/80 bg-emerald-950/40 text-emerald-200'
                      : 'border-red-800/80 bg-red-950/40 text-red-200'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {paymentMode === 'emi' && selectedPlan.id !== 'free' ? (
                  <Landmark className="h-4 w-4" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                <span>
                  {!token
                    ? 'Sign in to Complete Checkout'
                    : submitting
                      ? 'Authorizing Gateway...'
                      : selectedPlan.id === 'free'
                        ? 'Activate Free Plan'
                        : paymentMode === 'emi'
                          ? `Authorize $${downPaymentUsd.toFixed(2)} & Start ${termMonths}-Mo EMI`
                          : `Pay $${(billingCycle === 'annual' ? selectedPlan.annualPriceUsd : selectedPlan.monthlyPriceUsd).toFixed(2)} Now`}
                </span>
              </button>

              <div className="flex items-center gap-2 text-xs text-slate-500">
                <ShieldCheck className="h-4 w-4 text-slate-400" />
                <span>
                  Tokenized gateway · Idempotent Kafka billing outbox
                </span>
              </div>
            </form>
          </div>

          {/* Right Column: Live Amortization Preview or Summary */}
          <div className="lg:col-span-7 border-t border-slate-800 pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            {paymentMode === 'emi' && emiPreview && selectedPlan.emiEligible ? (
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-display text-base font-semibold text-white">
                    Amortization Schedule Preview
                  </h4>
                  <span className="font-mono-tabular text-xs text-slate-400">
                    Financed ${emiPreview.financedAmountUsd.toFixed(2)} · Total $
                    {emiPreview.totalPayableUsd.toFixed(2)}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div className="rounded-lg border border-slate-800 bg-[#0B0D11] p-3">
                    <div className="text-xs text-slate-500">Monthly EMI</div>
                    <div className="mt-1 font-mono-tabular text-lg font-semibold text-white">
                      ${emiPreview.monthlyInstallmentUsd.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#0B0D11] p-3">
                    <div className="text-xs text-slate-500">Interest Rate</div>
                    <div className="mt-1 font-mono-tabular text-lg font-semibold text-amber-400">
                      {emiPreview.aprPercent}% APR
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#0B0D11] p-3">
                    <div className="text-xs text-slate-500">Duration</div>
                    <div className="mt-1 font-mono-tabular text-lg font-semibold text-white">
                      {emiPreview.termMonths} mo
                    </div>
                  </div>
                </div>

                <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-[#0B0D11] text-slate-400">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">#</th>
                        <th className="px-3 py-2.5 font-medium">Due Date</th>
                        <th className="px-3 py-2.5 text-right font-medium">Principal</th>
                        <th className="px-3 py-2.5 text-right font-medium">Interest</th>
                        <th className="px-3 py-2.5 text-right font-medium">Installment</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono-tabular text-slate-300">
                      {emiPreview.schedule.map((row) => (
                        <tr key={row.installmentNumber} className="hover:bg-slate-800/30">
                          <td className="px-3 py-2 text-slate-400">
                            {row.installmentNumber}
                          </td>
                          <td className="px-3 py-2">{row.dueDate}</td>
                          <td className="px-3 py-2 text-right">
                            ${row.principalPortion.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-400">
                            ${row.interestPortion.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-white">
                            ${row.amountUsd.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <h4 className="font-display text-base font-semibold text-white">
                  Plan Capability Summary
                </h4>
                <p className="text-sm text-slate-400">
                  Instant provisioning across the Meridian streaming edge and profile authorization registry.
                </p>
                <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0B0D11] text-sm">
                  <div className="flex justify-between px-4 py-3">
                    <span className="text-slate-400">Selected Tier</span>
                    <span className="font-medium text-white">{selectedPlan.name}</span>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <span className="text-slate-400">Concurrent Streams</span>
                    <span className="font-mono-tabular text-white">
                      {selectedPlan.maxConcurrentStreams} simultaneous
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <span className="text-slate-400">Max Video Output</span>
                    <span className="text-white">{selectedPlan.maxResolution}</span>
                  </div>
                  <div className="flex justify-between px-4 py-3">
                    <span className="text-slate-400">Offline Downloads</span>
                    <span className="text-white">{selectedPlan.offlineDownloads}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Financing Contracts & Invoice Ledger */}
      {user && (
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#10131A] p-6">
            <h3 className="font-display text-lg font-semibold text-white">
              Active Financing Contracts
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Originated EMI contracts and remaining principal balance.
            </p>

            {financingContracts.length === 0 ? (
              <div className="mt-5 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No financing contracts originated yet. Select Plus or Premier above and choose EMI Financing to test installment scheduling.
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {financingContracts.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg border border-slate-800 bg-[#0B0D11] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {c.planName}
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-xs text-slate-400">
                          {c.paidInstallments}/{c.termMonths} paid · {c.aprPercent}% APR · $
                          {c.monthlyInstallmentUsd.toFixed(2)}/mo
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Remaining</div>
                        <div className="font-mono-tabular text-base font-semibold text-amber-400">
                          ${c.remainingBalanceUsd.toFixed(2)}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                      <span className="text-xs text-slate-400">
                        Status:{' '}
                        <span className="font-medium text-slate-200">
                          {c.status === 'settled' ? 'Fully Settled' : 'Active'}
                        </span>
                      </span>
                      {c.status === 'active' && (
                        <button
                          type="button"
                          disabled={payingContractId === c.id}
                          onClick={() => handlePayInstallment(c.id)}
                          className="rounded-md bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                        >
                          {payingContractId === c.id
                            ? 'Settling...'
                            : 'Pay Next Installment'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#10131A] p-6">
            <h3 className="font-display text-lg font-semibold text-white">
              Payment Gateway Invoices
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Settled subscription charges, PPV unlocks, and EMI payments.
            </p>

            {invoices.length === 0 ? (
              <div className="mt-5 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No settled transactions yet for this account.
              </div>
            ) : (
              <div className="mt-4 max-h-80 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-[#0B0D11] text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5 font-medium">Reference</th>
                      <th className="px-3 py-2.5 font-medium">Description</th>
                      <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {invoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono-tabular text-slate-400">
                          {inv.referenceCode}
                        </td>
                        <td className="px-3 py-2.5 text-slate-200">
                          <div>{inv.description}</div>
                          <div className="text-[11px] text-slate-500">
                            {inv.paymentMethod.toUpperCase()}
                            {inv.cardLast4 ? ` · •••• ${inv.cardLast4}` : ''} ·{' '}
                            {inv.createdAt.slice(0, 10)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold text-white">
                          ${inv.amountUsd.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
