import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, FileUp, Wallet, X } from "lucide-react";
import { authApi, formatApiError } from "../lib/api";
import { sendMediaContributionSubmissionEmail, sendMediaTeamWelcomeEmail } from "../lib/email";
import {
  allocationPayload,
  describeAllocationLines,
  isMissingDatabaseFunction,
  paymentMonthChoices,
  registrationFieldMessages,
  validateMediaTeamRegistration,
  validateSplitAllocations,
} from "../lib/mediaContributions";
import { useSettings } from "../context/SettingsContext";
import { ContributionMonthSplit } from "../components/media/ContributionMonthSplit";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";

const money = (n) =>
  `₦${Number(n || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export default function MediaContributionSubmitPage() {
  const { slug } = useParams();
  const { settings } = useSettings();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [done, setDone] = useState(null);
  const [memberId, setMemberId] = useState("");
  const [customName, setCustomName] = useState("");
  const [joinEmail, setJoinEmail] = useState("");
  const [joinPhone, setJoinPhone] = useState("");
  const [joinRole, setJoinRole] = useState("Team member");
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [useCustom, setUseCustom] = useState(false);
  const [receiptUrl, setReceiptUrl] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [calendar, setCalendar] = useState([]);
  const [splitSupported, setSplitSupported] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [amounts, setAmounts] = useState({});
  const identityRef = useRef("");

  const load = async () => {
    setLoading(true);
    try {
      const row = await authApi.getPublicMediaContributionMonth(slug);
      setData(row);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not load this month");
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const members = useMemo(
    () => (Array.isArray(data?.members) ? data.members : []),
    [data]
  );
  const anchor = data?.month;

  const fallbackCalendar = useMemo(() => {
    if (!anchor) return [];
    const person = members.find((member) => member.id === memberId);
    return [{
      id: anchor.id,
      label: anchor.label,
      slug: anchor.slug,
      year: anchor.year,
      month: anchor.month,
      is_open: anchor.is_open,
      relation: "current",
      paid: Boolean(!useCustom && person?.paid),
      amount: !useCustom && person?.paid ? person.amount : null,
    }];
  }, [anchor, members, memberId, useCustom]);

  useEffect(() => {
    if (!anchor) return undefined;
    const identity = useCustom ? `name:${customName.trim().toLowerCase()}` : `id:${memberId}`;
    const handle = window.setTimeout(async () => {
      try {
        const result = await authApi.getPublicMediaPaymentCalendar({
          slug,
          teamMemberId: useCustom ? null : memberId || null,
          fullName: useCustom ? customName.trim() : "",
        });
        const months = Array.isArray(result?.months) ? result.months : [];
        setSplitSupported(true);
        setCalendar(months);
        if (identityRef.current !== identity) {
          identityRef.current = identity;
          const current = months.find((month) => month.relation === "current" && !month.paid);
          setSelectedIds(current ? [current.id] : []);
          setAmounts({});
        }
      } catch (err) {
        if (!isMissingDatabaseFunction(err)) {
          toast.error(formatApiError(err.message) || "Could not load other months");
        }
        setSplitSupported(false);
        setCalendar(fallbackCalendar);
        if (identityRef.current !== identity) {
          identityRef.current = identity;
          const current = fallbackCalendar.find((month) => !month.paid);
          setSelectedIds(current ? [current.id] : []);
          setAmounts({});
        }
      }
    }, useCustom ? 400 : 0);
    return () => window.clearTimeout(handle);
  }, [anchor, slug, memberId, customName, useCustom, fallbackCalendar]);

  const identityChosen = useCustom ? customName.trim().length >= 2 : Boolean(memberId);
  const listedMember = useMemo(() => {
    const typed = customName.trim().toLowerCase();
    if (!useCustom || typed.length < 2) return null;
    return members.find((member) => String(member.full_name || "").trim().toLowerCase() === typed) || null;
  }, [useCustom, customName, members]);
  const registrationFields = useCustom
    ? registrationFieldMessages({
      full_name: customName,
      email: joinEmail,
      phone: joinPhone,
      role_label: joinRole,
    })
    : { name: "", email: "", phone: "", role: "" };
  const registrationErrors = useCustom
    ? validateMediaTeamRegistration({
      full_name: customName,
      email: joinEmail,
      phone: joinPhone,
      role_label: joinRole,
    })
    : [];

  const monthOptions = useMemo(
    () => paymentMonthChoices(
      splitSupported && calendar.length ? calendar : fallbackCalendar,
      anchor,
      { ahead: 3, hideSettled: identityChosen }
    ),
    [splitSupported, calendar, fallbackCalendar, anchor, identityChosen]
  );

  useEffect(() => {
    const allowed = new Set(monthOptions.map((month) => month.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => allowed.has(id));
      return next.length === current.length ? current : next;
    });
  }, [monthOptions]);

  const formReady = identityChosen
    && !listedMember
    && registrationErrors.length === 0
    && Boolean(paymentDate)
    && validateSplitAllocations({
    total,
    rows: monthOptions
      .filter((month) => selectedIds.includes(month.id))
      .map((month) => ({ monthId: month.id, amount: amounts[month.id] })),
  }).length === 0;

  const onReceiptChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await authApi.uploadContributionReceipt(file);
      setReceiptUrl(uploaded.url);
      setReceiptName(file.name);
      toast.success("Receipt uploaded");
    } catch (err) {
      toast.error(formatApiError(err.message) || "Receipt upload failed");
    } finally {
      setUploading(false);
    }
  };

  const toggleMonth = (id) => {
    setSelectedIds((current) => (
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    ));
  };

  const submit = async (e) => {
    e.preventDefault();
    const rows = monthOptions
      .filter((month) => selectedIds.includes(month.id))
      .map((month) => ({
        monthId: month.id,
        month_id: month.id,
        year: month.year,
        month: month.month,
        amount: amounts[month.id],
        label: month.label,
        provisional: month.provisional,
      }));
    const problems = validateSplitAllocations({ total, rows });
    if (!useCustom && !memberId) problems.unshift("Select your name");
    if (useCustom) {
      if (listedMember) problems.unshift("This name is already on the list. Select it instead of typing it.");
      problems.unshift(...validateMediaTeamRegistration({
        full_name: customName,
        email: joinEmail,
        phone: joinPhone,
        role_label: joinRole,
      }));
    }
    if (!paymentDate) problems.push("Enter the payment date");
    if (problems.length) {
      toast.error(problems[0]);
      return;
    }

    setSubmitting(true);
    try {
      const registration = useCustom
        ? {
          full_name: customName.trim(),
          email: joinEmail.trim(),
          phone: joinPhone.trim(),
          role_label: joinRole.trim() || "Team member",
        }
        : null;
      let result;
      if (useCustom || splitSupported) {
        result = await authApi.submitMediaContributionSplit({
          slug,
          teamMemberId: useCustom ? null : memberId || null,
          fullName: useCustom ? customName : "",
          total: Number(total),
          note,
          receiptUrl,
          paymentDate: paymentDate || null,
          allocations: rows.map((row) => allocationPayload(row)),
          register: registration,
        });
      } else if (rows.length === 1 && rows[0].monthId === anchor.id) {
        const single = await authApi.submitMediaContribution({
          slug,
          teamMemberId: useCustom ? null : memberId || null,
          fullName: useCustom ? customName : "",
          amount: Number(total),
          note,
          receiptUrl,
          paymentDate: paymentDate || null,
        });
        result = {
          ...single,
          total: single.amount,
          allocations: [{
            month_label: single.month_label || anchor.label,
            month_slug: single.month_slug || slug,
            amount: single.amount,
            action: "recorded",
          }],
        };
      } else {
        throw new Error("Splitting a payment across months needs the latest database update.");
      }

      setDone(result);
      const allocations = result.allocations || [];
      const mail = {
        fullName: result.full_name,
        amount: result.total || result.amount,
        monthLabel: allocations.map((row) => row.month_label).filter(Boolean).join(", ") || anchor.label,
        note,
        receiptUrl: result.receipt_url || receiptUrl,
        paymentDate: result.payment_date || paymentDate,
        monthSlug: allocations[0]?.month_slug || slug,
        allocations,
        memberEmail: result.email || "",
        memberPhone: result.phone || "",
        roleLabel: result.role_label || "",
        registered: Boolean(result.registered),
        adminEmail: settings.notificationEmail || "adenugaolajideadewale@gmail.com",
        secondaryEmails: settings.secondaryNotificationEmails,
        emailSubjects: settings.emailSubjects,
      };
      if (result.registered && result.email) {
        try {
          await sendMediaTeamWelcomeEmail({
            fullName: result.full_name,
            email: result.email,
            phone: result.phone,
            roleLabel: result.role_label,
          });
        } catch (emailErr) {
          console.warn("Welcome email failed:", emailErr.message);
        }
      }
      try {
        await sendMediaContributionSubmissionEmail(mail);
      } catch (emailErr) {
        console.warn("Contribution notify email failed:", emailErr.message);
      }
      toast.success("Thank you — your contribution was recorded.");
      await load();
      setMemberId("");
      setCustomName("");
      setJoinEmail("");
      setJoinPhone("");
      setJoinRole("Team member");
      setUseCustom(false);
      setTotal("");
      setNote("");
      setPaymentDate(new Date().toISOString().slice(0, 10));
      setReceiptUrl("");
      setReceiptName("");
      setSelectedIds([]);
      setAmounts({});
      identityRef.current = "";
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not submit");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-gray-500">
        Loading contribution form…
      </div>
    );
  }

  if (!data?.month) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 px-4">
        <p className="text-gray-600">This contribution link was not found.</p>
        <Button asChild variant="outline"><Link to="/">Go home</Link></Button>
      </div>
    );
  }

  const month = data.month;
  const doneLines = describeAllocationLines(done?.allocations || []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-red-50 via-white to-orange-50" data-testid="media-contribute-page">
      <section className="py-12 md:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-8">
            <Badge className="bg-red-100 text-red-700 hover:bg-red-100 mb-3">Social media team</Badge>
            <h1 className="text-3xl md:text-4xl font-bold text-gray-900 flex items-center justify-center gap-2">
              <Wallet className="h-8 w-8 text-red-600" /> {month.label}
            </h1>
            <p className="text-gray-600 mt-3 leading-relaxed max-w-2xl mx-auto">
              {month.intro || "Confirm your contribution after sending your payment. One transfer can cover this month, a past month that is still due, or a month ahead."}
            </p>
          </div>

          {done && (
            <Card className="mb-6 border-0 shadow-md bg-green-50">
              <CardContent className="p-5 flex items-start gap-3">
                <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-green-900">Recorded — thank you, {done.full_name}!</p>
                  <p className="text-sm text-green-800 mt-1">{money(done.total || done.amount)} applied</p>
                  {done.registered && (
                    <p className="text-sm text-green-800 mt-2">
                      You are on the media team now. Next time, select your name from the list.
                      A welcome email and a payment confirmation were sent to {done.email}.
                    </p>
                  )}
                  {doneLines.length > 0 && (
                    <ul className="mt-2 text-sm text-green-800 space-y-1">
                      {doneLines.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="border-0 shadow-xl">
            <CardContent className="p-6 md:p-8">
              <form onSubmit={submit} className="space-y-6">
                <div className="flex gap-2 text-sm">
                  <button
                    type="button"
                    className={`flex-1 rounded-full px-3 py-2 font-semibold ${!useCustom ? "bg-red-600 text-white" : "bg-gray-100 text-gray-600"}`}
                    onClick={() => setUseCustom(false)}
                  >
                    Select my name
                  </button>
                  <button
                    type="button"
                    className={`flex-1 rounded-full px-3 py-2 font-semibold ${useCustom ? "bg-red-600 text-white" : "bg-gray-100 text-gray-600"}`}
                    onClick={() => setUseCustom(true)}
                  >
                    Type my name
                  </button>
                </div>

                {!useCustom ? (
                  <div className="space-y-2">
                    <Label htmlFor="member">Your name *</Label>
                    <select
                      id="member"
                      required={!useCustom}
                      value={memberId}
                      onChange={(e) => setMemberId(e.target.value)}
                      className="w-full h-11 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="">Select your name…</option>
                      {members.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.full_name}{member.paid ? " · paid this month" : ""}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500">
                      Months you have already settled are hidden. You can cover anything still due, plus the next three months.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4 rounded-2xl border border-red-100 bg-red-50/40 p-4">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">Join the media team</p>
                      <p className="text-xs text-gray-600 mt-1">
                        Fill these once with your payment. Your name is added to the team, so next time you select it from the list.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="customName">Full name *</Label>
                      <Input
                        id="customName"
                        required={useCustom}
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="Full name"
                        aria-invalid={Boolean(registrationFields.name)}
                      />
                      {registrationFields.name ? <p className="text-xs text-amber-800">{registrationFields.name}</p> : null}
                      {listedMember && (
                        <div className="rounded-lg bg-white border border-amber-200 px-3 py-2 text-sm text-amber-900">
                          <p>{listedMember.full_name} is already on the team.</p>
                          <button
                            type="button"
                            className="mt-1 font-semibold text-red-700 hover:underline"
                            onClick={() => {
                              setUseCustom(false);
                              setMemberId(listedMember.id);
                            }}
                          >
                            Select this name instead
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="joinEmail">Email *</Label>
                        <Input
                          id="joinEmail"
                          type="email"
                          required={useCustom}
                          value={joinEmail}
                          onChange={(e) => setJoinEmail(e.target.value)}
                          placeholder="you@email.com"
                          autoComplete="email"
                          aria-invalid={Boolean(registrationFields.email)}
                        />
                        {registrationFields.email ? <p className="text-xs text-amber-800">{registrationFields.email}</p> : null}
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="joinPhone">Phone *</Label>
                        <Input
                          id="joinPhone"
                          type="tel"
                          required={useCustom}
                          value={joinPhone}
                          onChange={(e) => setJoinPhone(e.target.value)}
                          placeholder="080…"
                          autoComplete="tel"
                          aria-invalid={Boolean(registrationFields.phone)}
                        />
                        {registrationFields.phone ? <p className="text-xs text-amber-800">{registrationFields.phone}</p> : null}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="joinRole">Role</Label>
                      <Input
                        id="joinRole"
                        value={joinRole}
                        onChange={(e) => setJoinRole(e.target.value)}
                        placeholder="Team member"
                        aria-invalid={Boolean(registrationFields.role)}
                      />
                      {registrationFields.role ? <p className="text-xs text-amber-800">{registrationFields.role}</p> : <p className="text-xs text-gray-500">Leave this as Team member unless you have a specific role.</p>}
                    </div>
                  </div>
                )}

                <ContributionMonthSplit
                  months={monthOptions}
                  total={total}
                  onTotalChange={setTotal}
                  selectedIds={selectedIds}
                  onToggle={toggleMonth}
                  amounts={amounts}
                  onAmountChange={(id, value) => setAmounts((current) => ({ ...current, [id]: value }))}
                />

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="paymentDate">Payment date *</Label>
                    <Input
                      id="paymentDate"
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      max={new Date().toISOString().slice(0, 10)}
                    />
                    <p className="text-xs text-gray-500">The date you actually sent the money.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="note">Note (optional)</Label>
                    <Textarea
                      id="note"
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Payment reference or note"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="receipt">Receipt (optional)</Label>
                  <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-4">
                    {receiptUrl ? (
                      <div className="flex items-center justify-between gap-3">
                        <a
                          href={receiptUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm text-red-600 hover:underline truncate"
                        >
                          {receiptName || "View receipt"}
                        </a>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReceiptUrl("");
                            setReceiptName("");
                          }}
                        >
                          <X className="h-3.5 w-3.5 mr-1" /> Remove
                        </Button>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center gap-2 cursor-pointer text-center">
                        <FileUp className="h-6 w-6 text-red-600" />
                        <span className="text-sm font-medium text-gray-700">
                          {uploading ? "Uploading…" : "Upload payment receipt"}
                        </span>
                        <span className="text-xs text-gray-500">JPG, PNG, WEBP or PDF · max 8MB</span>
                        <input
                          id="receipt"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif,image/avif,.pdf,application/pdf"
                          className="hidden"
                          disabled={uploading}
                          onChange={onReceiptChange}
                        />
                      </label>
                    )}
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={!formReady || submitting || uploading}
                  className="w-full h-11 bg-red-600 hover:bg-red-700 disabled:bg-gray-300 disabled:text-gray-500 disabled:hover:bg-gray-300 disabled:cursor-not-allowed"
                >
                  {submitting ? "Submitting…" : useCustom ? "Register and confirm contribution" : "Confirm contribution"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {month.report_public && (
            <p className="text-center text-sm text-gray-500 mt-6">
              <Link to={`/contribute/media/${month.slug}/report`} className="text-red-600 hover:underline">
                View this month’s team report
              </Link>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
