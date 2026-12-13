import { useEffect } from "react";
import { CheckCircle2 } from "lucide-react";
import { allocationRemainder, formatNaira, splitAmountEvenly } from "../../lib/mediaContributions";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

const GROUP_COPY = {
  past: { title: "Past months", hint: "Settle anything still outstanding" },
  current: { title: "This month", hint: "The page you opened" },
  future: { title: "Upcoming months", hint: "Pay up to three months ahead" },
};

function MonthCard({ month, selected, disabled, onToggle }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={() => onToggle(month.id)}
      className={`rounded-2xl border px-3 py-3 text-left transition disabled:opacity-50 ${
        selected
          ? "border-red-600 bg-white shadow-md ring-2 ring-red-100"
          : "border-gray-200 bg-white hover:border-red-200"
      } ${month.paid && !selected ? "border-emerald-200 bg-emerald-50/70" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-[0.14em] text-gray-400">
          {month.relation === "past" ? "Past" : month.relation === "future" ? "Upcoming" : "This page"}
        </span>
        {month.paid ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            <CheckCircle2 className="h-3 w-3" /> Paid
          </span>
        ) : (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Due
          </span>
        )}
      </div>
      <p className="mt-2 font-semibold text-gray-900">{month.label}</p>
      {month.paid && month.amount != null ? (
        <p className="mt-1 text-xs text-emerald-800">On record {formatNaira(month.amount)}</p>
      ) : (
        <p className="mt-1 text-xs text-gray-500">No payment recorded</p>
      )}
      {!month.is_open ? (
        <p className="mt-1 text-[10px] text-gray-400">Closed · you can still settle it</p>
      ) : null}
    </button>
  );
}

export function ContributionMonthSplit({
  months = [],
  total,
  onTotalChange,
  selectedIds = [],
  onToggle,
  amounts = {},
  onAmountChange,
  disabled = false,
}) {
  const selected = months
    .filter((month) => selectedIds.includes(month.id))
    .sort((a, b) => Number(a.year) - Number(b.year) || Number(a.month) - Number(b.month));
  const remainder = allocationRemainder(total, selected.map((month) => amounts[month.id]));
  const paidSelected = selected.filter((month) => month.paid);

  useEffect(() => {
    if (selectedIds.length !== 1) return;
    const only = selectedIds[0];
    if (String(amounts[only] ?? "") === String(total ?? "")) return;
    onAmountChange(only, total);
    // Keep a single selected month aligned with the transfer total.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, total]);

  const splitEvenly = () => {
    const parts = splitAmountEvenly(total, selected.length);
    selected.forEach((month, index) => {
      onAmountChange(month.id, parts[index] == null ? "" : String(parts[index]));
    });
  };

  const groups = ["past", "current", "future"]
    .map((key) => ({ key, ...GROUP_COPY[key], items: months.filter((month) => month.relation === key) }))
    .filter((group) => group.items.length);

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="split-total">Total sent (₦)</Label>
        <Input
          id="split-total"
          type="number"
          min="1"
          step="0.01"
          required
          disabled={disabled}
          value={total}
          onChange={(event) => onTotalChange(event.target.value)}
          placeholder="e.g. 6000"
        />
        <p className="text-xs text-gray-500">
          Enter the full transfer, then choose the months it should cover.
        </p>
      </div>

      {groups.length === 0 ? (
        <p className="text-sm text-gray-500">Months will appear here once they are set up.</p>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="mb-2">
                <p className="text-sm font-semibold text-gray-900">{group.title}</p>
                <p className="text-xs text-gray-500">{group.hint}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {group.items.map((month) => (
                  <MonthCard
                    key={month.id}
                    month={month}
                    selected={selectedIds.includes(month.id)}
                    disabled={disabled}
                    onToggle={onToggle}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {selected.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-gray-900">Divide the total</p>
            <button
              type="button"
              className="text-xs font-semibold text-red-700 hover:underline disabled:opacity-50"
              disabled={disabled || selected.length < 2 || !(Number(total) > 0)}
              onClick={splitEvenly}
            >
              Split evenly
            </button>
          </div>
          {selected.map((month) => (
            <div key={month.id} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 truncate">{month.label}</p>
                {month.paid ? (
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Paid</p>
                ) : null}
              </div>
              <Input
                type="number"
                min="1"
                step="0.01"
                aria-label={`Amount for ${month.label}`}
                disabled={disabled}
                value={amounts[month.id] ?? ""}
                onChange={(event) => onAmountChange(month.id, event.target.value)}
                className="w-32"
              />
            </div>
          ))}
          {remainder == null ? (
            <p className="text-sm text-gray-500">Enter the total, then assign it across the selected months.</p>
          ) : remainder === 0 ? (
            <p className="text-sm text-emerald-700">The total is fully assigned.</p>
          ) : remainder > 0 ? (
            <p className="text-sm text-amber-700">{formatNaira(remainder)} still to assign.</p>
          ) : (
            <p className="text-sm text-amber-700">{formatNaira(Math.abs(remainder))} over the total.</p>
          )}
          {paidSelected.length > 0 ? (
            <p className="text-xs text-emerald-800 leading-relaxed">
              {paidSelected.map((month) => month.label).join(", ")} already {paidSelected.length === 1 ? "has" : "have"} a payment. Saving replaces the amount on record for {paidSelected.length === 1 ? "that month" : "those months"}.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
