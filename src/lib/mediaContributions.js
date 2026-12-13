export const formatContributionPaymentDate = (dateStr) => {
  if (!dateStr) return null;
  return new Date(`${dateStr}T12:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

export const isReceiptImage = (url) => {
  if (!url) return false;
  const path = url.split("?")[0].toLowerCase();
  return /\.(jpe?g|png|webp|gif)$/.test(path);
};

/** Mask individual contribution amounts on public team reports. */
export const PRIVATE_AMOUNT_MASK = "₦****";

export const isPrivateContributionAmount = (entry) =>
  Boolean(entry?.amount_private) || entry?.amount == null || entry?.amount === "";

export const formatPrivateOrMoney = (entry, moneyFn) => {
  if (isPrivateContributionAmount(entry)) return PRIVATE_AMOUNT_MASK;
  return moneyFn(entry.amount);
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Client-side checks for the admin form. The RPC still accepts omitted fields. */
export function validateContributionPayment(form = {}) {
  const errors = [];
  const amountRaw = String(form.amount ?? "").trim();
  const amount = Number(amountRaw);
  if (!amountRaw || !Number.isFinite(amount) || amount <= 0) {
    errors.push("Enter an amount greater than 0");
  }

  const paymentDate = String(form.payment_date || "").trim();
  if (paymentDate) {
    const parsed = new Date(`${paymentDate}T12:00:00Z`);
    if (!DATE_RE.test(paymentDate) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== paymentDate) {
      errors.push("Enter a valid payment date");
    }
  }

  const name = String(form.full_name || "").trim();
  if (!form.team_member_id && name.length < 2) {
    errors.push("Select a team member or enter a name");
  }

  const receipt = String(form.receipt_url || "").trim();
  if (receipt && !receipt.toLowerCase().startsWith("http")) {
    errors.push("Receipt link must start with http");
  }

  if (form.month_id !== undefined && form.month_id !== null && !String(form.month_id).trim()) {
    errors.push("Month is required");
  }

  return errors;
}

/**
 * Payload for admin_upsert_media_contribution.
 * Older callers omit keys and the database keeps the stored value.
 * The edit form sets update_month, and clear_team_member only when the
 * member select is cleared, so a blank member id does not unlink anyone.
 */
export function buildContributionUpsertData(form = {}, { editing = false } = {}) {
  const data = {
    month_id: form.month_id,
    amount: form.amount,
    full_name: form.full_name ?? "",
  };
  if (Object.prototype.hasOwnProperty.call(form, "note")) data.note = form.note ?? "";
  if (Object.prototype.hasOwnProperty.call(form, "receipt_url")) data.receipt_url = form.receipt_url ?? "";
  if (form.payment_date) data.payment_date = form.payment_date;
  if (form.team_member_id) {
    data.team_member_id = form.team_member_id;
  } else if (editing) {
    data.clear_team_member = true;
  }
  if (editing) data.update_month = true;
  return data;
}

export const formatContributionShareLine = (entry, { money, hideAmount = false } = {}) => {
  const amountLabel =
    hideAmount || isPrivateContributionAmount(entry)
      ? PRIVATE_AMOUNT_MASK
      : money(entry.amount);
  const parts = [`• ${entry.full_name} — ${amountLabel}`];
  const paidOn = formatContributionPaymentDate(entry.payment_date);
  if (paidOn) parts.push(`paid ${paidOn}`);
  if (entry.payment_batch_id && entry.split_total != null && !hideAmount && !isPrivateContributionAmount(entry)) {
    parts.push(`split from ${money(entry.split_total)}`);
  }
  if (entry.receipt_url) parts.push("receipt attached");
  return parts.join(" · ");
};

export function formatNaira(amount) {
  return `₦${Number(amount || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

/** Split a naira total into `count` parts that add back to the same kobo. */
export function splitAmountEvenly(total, count) {
  const people = Number(count);
  const cents = Math.round(Number(total) * 100);
  if (!Number.isInteger(people) || people < 1 || !Number.isFinite(cents) || cents <= 0) return [];
  const base = Math.floor(cents / people);
  let leftover = cents - base * people;
  return Array.from({ length: people }, () => {
    const extra = leftover > 0 ? 1 : 0;
    if (leftover > 0) leftover -= 1;
    return (base + extra) / 100;
  });
}

/** Positive means money still to assign. Negative means the lines are over the total. */
export function allocationRemainder(total, amounts) {
  const raw = String(total ?? "").trim();
  if (!raw) return null;
  const totalCents = Math.round(Number(raw) * 100);
  if (!Number.isFinite(totalCents)) return null;
  const used = (amounts || []).reduce((sum, value) => {
    const cents = Math.round(Number(value) * 100);
    return sum + (Number.isFinite(cents) ? cents : 0);
  }, 0);
  return (totalCents - used) / 100;
}

export function validateSplitAllocations({ total, rows } = {}) {
  const errors = [];
  const totalNum = Number(String(total ?? "").trim());
  if (!String(total ?? "").trim() || !Number.isFinite(totalNum) || totalNum <= 0) {
    errors.push("Enter the total amount sent");
  }
  const lines = Array.isArray(rows) ? rows : [];
  if (!lines.length) errors.push("Choose at least one month");
  const seen = new Set();
  let used = 0;
  lines.forEach((row) => {
    const monthId = String(row?.monthId || row?.month_id || "").trim();
    if (!monthId) errors.push("Each line needs a month");
    else if (seen.has(monthId)) errors.push("Each month can only be selected once");
    else seen.add(monthId);
    const amount = Number(row?.amount);
    if (!Number.isFinite(amount) || amount <= 0) errors.push("Each month needs an amount greater than 0");
    else used += Math.round(amount * 100);
  });
  if (lines.length && Number.isFinite(totalNum) && totalNum > 0 && Math.round(totalNum * 100) - used !== 0) {
    errors.push("Month amounts must add up to the total");
  }
  return errors;
}

export function describeAllocationLines(allocations = []) {
  return (allocations || []).map((row) => {
    const money = formatNaira(row.amount);
    const label = row.month_label || row.label || "Month";
    if (row.action === "updated") {
      const was = row.previous_amount != null ? ` Previously ${formatNaira(row.previous_amount)}.` : "";
      const flag = row.paid_before ? " Already paid." : "";
      return `${label} — ${money} updated.${was}${flag}`;
    }
    return `${label} — ${money} recorded.`;
  });
}

export function isMissingDatabaseFunction(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("could not find the function") || msg.includes("schema cache");
}

export function monthRelation(anchor, month) {
  const anchorKey = Number(anchor?.year) * 12 + Number(anchor?.month);
  const monthKey = Number(month?.year) * 12 + Number(month?.month);
  if (!Number.isFinite(anchorKey) || !Number.isFinite(monthKey)) return "current";
  if (monthKey < anchorKey) return "past";
  if (monthKey > anchorKey) return "future";
  return "current";
}

export const CONTRIBUTION_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function addContributionMonths(year, month, offset) {
  const index = Number(year) * 12 + (Number(month) - 1) + Number(offset);
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * Outstanding months plus at least `ahead` months after the page month.
 * Settled months are left out once we know who is paying.
 */
export function paymentMonthChoices(months, anchor, { ahead = 3, hideSettled = false } = {}) {
  const byKey = new Map();
  const remember = (month) => {
    const year = Number(month?.year);
    const mon = Number(month?.month);
    if (!year || mon < 1 || mon > 12) return;
    const key = `${year}-${mon}`;
    if (byKey.has(key)) return;
    byKey.set(key, {
      ...month,
      year,
      month: mon,
      relation: monthRelation(anchor, { year, month: mon }),
    });
  };

  (months || []).forEach(remember);

  if (Number(anchor?.year) && Number(anchor?.month)) {
    for (let step = 1; step <= ahead; step += 1) {
      const next = addContributionMonths(anchor.year, anchor.month, step);
      const key = `${next.year}-${next.month}`;
      if (byKey.has(key)) continue;
      const label = `${CONTRIBUTION_MONTH_NAMES[next.month - 1]} ${next.year}`;
      remember({
        id: `ahead-${next.year}-${next.month}`,
        label,
        slug: CONTRIBUTION_MONTH_NAMES[next.month - 1].toLowerCase(),
        year: next.year,
        month: next.month,
        is_open: true,
        paid: false,
        amount: null,
        provisional: true,
      });
    }
  }

  const list = [...byKey.values()].filter((month) => !(hideSettled && month.paid));
  list.sort((a, b) => a.year - b.year || a.month - b.month);
  return list;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Fields shown when someone types a name that is not on the roster. */
export function validateMediaTeamRegistration(form = {}) {
  const errors = [];
  const name = String(form.full_name || "").trim();
  if (name.length < 2) errors.push("Enter your full name");
  if (name.length > 120) errors.push("Name is too long");
  const email = String(form.email || "").trim();
  if (!EMAIL_RE.test(email)) errors.push("Enter a valid email address");
  const digits = String(form.phone || "").replace(/\D/g, "");
  if (digits.length < 7) errors.push("Enter a phone number");
  const role = String(form.role_label || "").trim();
  if (role.length > 80) errors.push("Role is too long");
  return errors;
}

/** One message per registration field, for the hint under that input. */
export function registrationFieldMessages(form = {}) {
  const errors = validateMediaTeamRegistration(form);
  const pick = (pattern) => errors.find((message) => pattern.test(message)) || "";
  return {
    name: pick(/name/i),
    email: pick(/email/i),
    phone: pick(/phone/i),
    role: pick(/role/i),
  };
}

const MONTH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function allocationPayload(row) {
  const id = String(row?.monthId || row?.month_id || "").trim();
  return {
    month_id: MONTH_UUID.test(id) ? id : null,
    year: Number(row?.year) || null,
    month: Number(row?.month) || null,
    amount: Number(row?.amount),
  };
}
