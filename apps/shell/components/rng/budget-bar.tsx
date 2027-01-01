"use client";

import { useState, useCallback } from "react";
import { usePlaidLink } from "react-plaid-link";
import type { BudgetInfo } from "@/lib/rng-api";
import { createPlaidLinkToken, exchangePlaidToken } from "@/lib/rng-api";
import { LoadError } from "@/components/load-error";
import { useSiteOwner } from "@/lib/use-site-owner";
import { humanizeError } from "@/lib/humanize-error";

function formatMoney(n: number | null): string {
  if (n === null) return "—";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function PlaidConnectButton({ onConnected }: { onConnected: () => void }) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGetToken() {
    setLoading(true);
    setError(null);
    try {
      const token = await createPlaidLinkToken();
      setLinkToken(token);
    } catch (err) {
      console.error("Failed to create link token:", err);
      setError(humanizeError(err, "Failed to start bank connect"));
    } finally {
      setLoading(false);
    }
  }

  const onSuccess = useCallback(
    async (publicToken: string) => {
      setError(null);
      try {
        await exchangePlaidToken(publicToken);
        onConnected();
      } catch (err) {
        console.error("Failed to exchange token:", err);
        setError(humanizeError(err, "Failed to link bank account"));
      }
    },
    [onConnected]
  );

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess,
  });

  const button = !linkToken ? (
    <button
      onClick={handleGetToken}
      disabled={loading}
      className="px-4 py-2 bg-orange-600 text-white rounded-md hover:bg-orange-700 text-sm disabled:opacity-50"
    >
      {loading ? "Loading..." : "Connect Bank"}
    </button>
  ) : (
    <button
      onClick={() => open()}
      disabled={!ready}
      className="px-4 py-2 bg-orange-600 text-white rounded-md hover:bg-orange-700 text-sm disabled:opacity-50"
    >
      {ready ? "Connect Bank" : "Loading..."}
    </button>
  );

  if (!error) return button;

  return (
    <div className="flex flex-col items-center gap-2">
      {button}
      <p className="text-xs text-red-400">{error}</p>
    </div>
  );
}

interface BudgetBarProps {
  budget: BudgetInfo | null;
  error?: string | null;
  onRetry?: () => void;
  onRefresh?: () => void;
  onManualOverride?: (balance: number, lastMonthSpend: number) => void;
}

export function BudgetBar({ budget, error, onRetry, onRefresh, onManualOverride }: BudgetBarProps) {
  const [editing, setEditing] = useState(false);
  // Only the site's owner can link a bank; everyone else types the numbers in.
  const isOwner = useSiteOwner();
  const [manualBalance, setManualBalance] = useState("");
  const [manualSpend, setManualSpend] = useState("");

  if (!budget && !error) return <div className="text-gray-400 text-sm">Loading budget...</div>;

  // SHAN-621: the editor is checked before the failed-load card, because
  // entering the numbers by hand is the way through when Plaid is down.
  if (!budget && !editing) {
    return (
      <div className="bg-white/5 rounded-lg p-6 text-center space-y-3">
        <LoadError message={error ?? "Couldn't load your budget."} onRetry={onRetry} />
        <button
          onClick={() => setEditing(true)}
          className="px-4 py-2 border border-white/20 text-gray-300 rounded-md hover:bg-white/10 text-sm"
        >
          Enter Manually
        </button>
      </div>
    );
  }

  if (budget && !budget.connected && !editing) {
    return (
      <div className="bg-white/5 rounded-lg p-6 text-center space-y-3">
        <p className="text-gray-400">{isOwner ? "Connect your bank or enter manually" : "Enter your balance to get a budget"}</p>
        {error && <LoadError message={error} onRetry={onRetry} />}
        <div className="flex items-center justify-center gap-3">
          {isOwner && <PlaidConnectButton onConnected={() => onRefresh?.()} />}
          <button
            onClick={() => setEditing(true)}
            className="px-4 py-2 border border-white/20 text-gray-300 rounded-md hover:bg-white/10 text-sm"
          >
            Enter Manually
          </button>
        </div>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="bg-white/5 rounded-lg p-4">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <label htmlFor="rng-manual-balance" className="text-xs text-gray-400 uppercase tracking-wider block mb-1">Balance</label>
            <input
              id="rng-manual-balance"
              type="number"
              step="0.01"
              value={manualBalance}
              onChange={(e) => setManualBalance(e.target.value)}
              placeholder="2000.00"
              className="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-orange-500"
            />
          </div>
          <div className="flex-1">
            <label htmlFor="rng-manual-spend" className="text-xs text-gray-400 uppercase tracking-wider block mb-1">Last Month Spend</label>
            <input
              id="rng-manual-spend"
              type="number"
              step="0.01"
              value={manualSpend}
              onChange={(e) => setManualSpend(e.target.value)}
              placeholder="1000.00"
              className="w-full bg-white/5 border border-white/10 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-orange-500"
            />
          </div>
          <div className="flex gap-2 sm:contents">
            <button
              onClick={() => {
                const b = parseFloat(manualBalance);
                const s = parseFloat(manualSpend);
                if (!isNaN(b) && !isNaN(s)) {
                  onManualOverride?.(b, s);
                  setEditing(false);
                }
              }}
              disabled={!manualBalance || !manualSpend}
              className="flex-1 sm:flex-none px-4 py-2 bg-orange-600 text-white rounded-md hover:bg-orange-700 text-sm disabled:opacity-50"
            >
              Save
            </button>
            <button
              onClick={() => setEditing(false)}
              className="flex-1 sm:flex-none px-4 py-2 text-gray-400 hover:text-white text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Only reachable with a budget: every null-budget case returned above.
  if (!budget) return null;

  const remaining = budget.remaining_budget ?? 0;
  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white/5 rounded-lg p-4">
          <p className="text-xs text-gray-400 uppercase tracking-wider">Balance</p>
          <p className="text-2xl font-bold text-white mt-1">{formatMoney(budget.balance)}</p>
        </div>
        <div className="bg-white/5 rounded-lg p-4">
          <p className="text-xs text-gray-400 uppercase tracking-wider">Last Month Spend</p>
          <p className="text-2xl font-bold text-gray-300 mt-1">{formatMoney(budget.last_month_spend)}</p>
        </div>
        <div className="bg-white/5 rounded-lg p-4">
          <p className="text-xs text-gray-400 uppercase tracking-wider">Remaining Budget</p>
          <p className={`text-2xl font-bold mt-1 ${remaining < 0 ? "text-red-400" : "text-green-400"}`}>
            {formatMoney(budget.remaining_budget)}
          </p>
        </div>
      </div>
      {error && (
        <div className="mt-2">
          <LoadError message={error} onRetry={onRetry} stale />
        </div>
      )}
      <button
        onClick={() => setEditing(true)}
        className="mt-2 text-xs text-gray-400 hover:text-gray-200 transition-colors"
      >
        Override manually
      </button>
    </div>
  );
}
