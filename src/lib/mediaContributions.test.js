import {
  allocationRemainder,
  buildContributionUpsertData,
  describeAllocationLines,
  splitAmountEvenly,
  paymentMonthChoices,
  validateContributionPayment,
  registrationFieldMessages,
  validateMediaTeamRegistration,
  validateSplitAllocations,
} from "./mediaContributions";

describe("contribution payment validation", () => {
  const valid = {
    team_member_id: "member-1",
    full_name: "Ada Okonkwo",
    amount: "2500",
    payment_date: "2026-10-28",
    note: "October dues",
    receipt_url: "https://example.com/receipt.pdf",
    month_id: "month-1",
  };

  test("accepts a complete payment, including a future date and a long note", () => {
    expect(validateContributionPayment(valid)).toEqual([]);
    expect(validateContributionPayment({ ...valid, payment_date: "2027-01-02" })).toEqual([]);
    expect(validateContributionPayment({ ...valid, payment_date: "", note: "x".repeat(1001) })).toEqual([]);
  });

  test("requires a positive amount, a real date when one is typed, and a name", () => {
    expect(validateContributionPayment({ ...valid, amount: "0" })).toContain(
      "Enter an amount greater than 0"
    );
    expect(validateContributionPayment({ ...valid, amount: "nope" })).toContain(
      "Enter an amount greater than 0"
    );
    expect(validateContributionPayment({ ...valid, payment_date: "2026-02-31" })).toContain(
      "Enter a valid payment date"
    );
    expect(
      validateContributionPayment({ ...valid, team_member_id: "", full_name: "A" })
    ).toContain("Select a team member or enter a name");
  });

  test("rejects a receipt that does not start with http", () => {
    expect(validateContributionPayment({ ...valid, receipt_url: "javascript:alert(1)" })).toContain(
      "Receipt link must start with http"
    );
    expect(validateContributionPayment({ ...valid, receipt_url: "HTTP://example.com/r.pdf" })).toEqual([]);
    expect(validateContributionPayment({ ...valid, month_id: "  " })).toContain("Month is required");
  });
});

describe("contribution upsert payload", () => {
  const form = {
    month_id: "month-1",
    team_member_id: "member-1",
    full_name: "Ada Okonkwo",
    amount: "2500",
    payment_date: "2026-10-28",
    note: "October dues",
    receipt_url: "https://example.com/receipt.pdf",
  };

  test("a new payment does not send the edit-only flags", () => {
    const data = buildContributionUpsertData(form, { editing: false });
    expect(data.team_member_id).toBe("member-1");
    expect(data.update_month).toBeUndefined();
    expect(data.clear_team_member).toBeUndefined();
    expect(data.payment_date).toBe("2026-10-28");
  });

  test("a new payment with no date omits payment_date so the database uses today", () => {
    const data = buildContributionUpsertData(
      { month_id: "month-1", full_name: "Ada Okonkwo", amount: "10", payment_date: "" },
      { editing: false }
    );
    expect(data.payment_date).toBeUndefined();
    expect(data.note).toBeUndefined();
    expect(data.receipt_url).toBeUndefined();
    expect(data.team_member_id).toBeUndefined();
    expect(data.clear_team_member).toBeUndefined();
  });

  test("an edit keeps the member unless the select is cleared, and opts in to a month change", () => {
    const kept = buildContributionUpsertData(form, { editing: true });
    expect(kept.update_month).toBe(true);
    expect(kept.team_member_id).toBe("member-1");
    expect(kept.clear_team_member).toBeUndefined();

    const cleared = buildContributionUpsertData(
      { ...form, team_member_id: "", full_name: "Guest giver", payment_date: "" },
      { editing: true }
    );
    expect(cleared.team_member_id).toBeUndefined();
    expect(cleared.clear_team_member).toBe(true);
    expect(cleared.payment_date).toBeUndefined();
    expect(cleared.note).toBe("October dues");
    expect(cleared.receipt_url).toBe("https://example.com/receipt.pdf");
  });
});

describe("media team self registration", () => {
  test("requires a name, a real email, and a phone number", () => {
    expect(validateMediaTeamRegistration({
      full_name: "Ada Okonkwo",
      email: "ada@example.com",
      phone: "08012345678",
      role_label: "Editor",
    })).toEqual([]);
    expect(validateMediaTeamRegistration({
      full_name: "A",
      email: "not-an-email",
      phone: "12",
      role_label: "",
    })).toEqual([
      "Enter your full name",
      "Enter a valid email address",
      "Enter a phone number",
    ]);
    expect(registrationFieldMessages({
      full_name: "A",
      email: "not-an-email",
      phone: "12",
      role_label: "",
    })).toEqual({
      name: "Enter your full name",
      email: "Enter a valid email address",
      phone: "Enter a phone number",
      role: "",
    });
  });
});

describe("split payments across months", () => {
  test("splits a total into parts that add back exactly", () => {
    expect(splitAmountEvenly(6000, 3)).toEqual([2000, 2000, 2000]);
    expect(splitAmountEvenly(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(allocationRemainder(6000, [2000, 1500, 2500])).toBe(0);
    expect(allocationRemainder(6000, [2000])).toBe(4000);
    expect(allocationRemainder("100", [60, 50])).toBe(-10);
  });

  test("requires the month lines to add up to the transfer", () => {
    expect(validateSplitAllocations({
      total: "6000",
      rows: [
        { monthId: "oct", amount: "2000" },
        { monthId: "nov", amount: "4000" },
      ],
    })).toEqual([]);
    expect(validateSplitAllocations({ total: "6000", rows: [{ monthId: "oct", amount: "2000" }] })).toContain(
      "Month amounts must add up to the total"
    );
    expect(validateSplitAllocations({ total: "", rows: [] })).toContain("Enter the total amount sent");
  });

  test("describes a new month and a replaced paid month", () => {
    expect(describeAllocationLines([
      { month_label: "October 2026", amount: 2000, action: "recorded" },
      { month_label: "November 2026", amount: 4000, action: "updated", previous_amount: 1500, paid_before: true },
    ])).toEqual([
      "October 2026 — ₦2,000 recorded.",
      "November 2026 — ₦4,000 updated. Previously ₦1,500. Already paid.",
    ]);
  });

  test("hides settled months and always offers three months ahead", () => {
    const anchor = { id: "nov", year: 2026, month: 11, label: "November 2026" };
    const months = [
      { id: "oct", year: 2026, month: 10, label: "October 2026", paid: true, amount: 2000 },
      { id: "nov", year: 2026, month: 11, label: "November 2026", paid: true, amount: 4000 },
      { id: "dec", year: 2026, month: 12, label: "December 2026", paid: false },
    ];
    const open = paymentMonthChoices(months, anchor, { ahead: 3, hideSettled: false });
    expect(open.map((month) => month.label)).toEqual([
      "October 2026",
      "November 2026",
      "December 2026",
      "January 2027",
      "February 2027",
    ]);
    const settled = paymentMonthChoices(months, anchor, { ahead: 3, hideSettled: true });
    expect(settled.map((month) => month.label)).toEqual([
      "December 2026",
      "January 2027",
      "February 2027",
    ]);
    expect(settled.find((month) => month.label === "January 2027").id).toBe("ahead-2027-1");
  });
});
