import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { CheckCircle2, FileUp, Wallet, X } from "lucide-react";
import { authApi, formatApiError } from "../lib/api";
import { sendDepartmentContributionEmails } from "../lib/email";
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

const ACCENTS = {
  amber: { page: "from-amber-50 via-white to-orange-50", badge: "bg-amber-100 text-amber-800", button: "bg-amber-600 hover:bg-amber-700", panel: "border-amber-100 bg-amber-50/50" },
  red: { page: "from-red-50 via-white to-orange-50", badge: "bg-red-100 text-red-700", button: "bg-red-600 hover:bg-red-700", panel: "border-red-100 bg-red-50/40" },
  emerald: { page: "from-emerald-50 via-white to-teal-50", badge: "bg-emerald-100 text-emerald-800", button: "bg-emerald-600 hover:bg-emerald-700", panel: "border-emerald-100 bg-emerald-50/50" },
  sky: { page: "from-sky-50 via-white to-cyan-50", badge: "bg-sky-100 text-sky-800", button: "bg-sky-600 hover:bg-sky-700", panel: "border-sky-100 bg-sky-50/50" },
  violet: { page: "from-violet-50 via-white to-fuchsia-50", badge: "bg-violet-100 text-violet-800", button: "bg-violet-600 hover:bg-violet-700", panel: "border-violet-100 bg-violet-50/50" },
};

const money = (n) => `₦${Number(n || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export default function DepartmentContributionSubmitPage() {
  const { departmentSlug, monthSlug } = useParams();
  const { settings } = useSettings();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [done, setDone] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [rosterId, setRosterId] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [customName, setCustomName] = useState("");
  const [joinEmail, setJoinEmail] = useState("");
  const [joinPhone, setJoinPhone] = useState("");
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [receiptUrl, setReceiptUrl] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [calendar, setCalendar] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [amounts, setAmounts] = useState({});
  const identityRef = useRef("");

  const load = async () => {
    setLoading(true);
    try {
      const row = await authApi.getPublicDepartmentContributionMonth(departmentSlug, monthSlug);
      setData(row);
      setLoadError("");
    } catch (err) {
      const message = formatApiError(err.message) || "Could not load this contribution page";
      toast.error(message);
      setLoadError(message);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departmentSlug, monthSlug]);

  const members = useMemo(() => (Array.isArray(data?.members) ? data.members : []), [data]);
  const anchor = data?.month;
  const accent = ACCENTS[data?.department?.accent] || ACCENTS.amber;
  const tone = ACCENTS[data?.department?.accent] ? data.department.accent : "amber";

  useEffect(() => {
    if (!anchor) return undefined;
    const identity = useCustom ? `name:${customName.trim().toLowerCase()}` : `id:${rosterId}`;
    const handle = window.setTimeout(async () => {
      try {
        const result = await authApi.getPublicDepartmentPaymentCalendar({
          departmentSlug,
          monthSlug,
          rosterId: useCustom ? null : rosterId || null,
        });
        const months = Array.isArray(result?.months) ? result.months : [];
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
      }
    }, useCustom ? 400 : 0);
    return () => window.clearTimeout(handle);
  }, [anchor, departmentSlug, monthSlug, rosterId, customName, useCustom]);

  const identityChosen = useCustom ? customName.trim().length >= 2 : Boolean(rosterId);
  const listedMember = useMemo(() => {
    const typed = customName.trim().toLowerCase();
    if (!useCustom || typed.length < 2) return null;
    return members.find((member) => String(member.full_name || "").trim().toLowerCase() === typed) || null;
  }, [useCustom, customName, members]);
  const registrationFields = useCustom
    ? registrationFieldMessages({ full_name: customName, email: joinEmail, phone: joinPhone, role_label: "Member" })
    : { name: "", email: "", phone: "", role: "" };
  const registrationErrors = useCustom
    ? validateMediaTeamRegistration({ full_name: customName, email: joinEmail, phone: joinPhone, role_label: "Member" })
    : [];

  const monthOptions = useMemo(
    () => paymentMonthChoices(calendar.length ? calendar : (anchor ? [{ ...anchor, relation: "current", paid: false }] : []), anchor, { ahead: 3, hideSettled: identityChosen }),
    [calendar, anchor, identityChosen]
  );

  useEffect(() => {
    const allowed = new Set(monthOptions.map((month) => month.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => allowed.has(id));
      return next.length === current.length ? current : next;
    });
  }, [monthOptions]);

  const rows = monthOptions
    .filter((month) => selectedIds.includes(month.id))
    .map((month) => ({
      monthId: month.id,
      month_id: month.id,
      year: month.year,
      month: month.month,
      amount: amounts[month.id],
      label: month.label,
    }));

  const formReady = identityChosen
    && !listedMember
    && registrationErrors.length === 0
    && Boolean(paymentDate)
    && validateSplitAllocations({ total, rows }).length === 0;

  const submit = async (event) => {
    event.preventDefault();
    const problems = validateSplitAllocations({ total, rows });
    if (!useCustom && !rosterId) problems.unshift("Select your name");
    if (useCustom) {
      if (listedMember) problems.unshift("This name is already on the list. Select it instead.");
      problems.unshift(...registrationErrors);
    }
    if (!paymentDate) problems.push("Enter the payment date");
    if (problems.length) {
      toast.error(problems[0]);
      return;
    }
    setSubmitting(true);
    try {
      const result = await authApi.submitDepartmentContributionSplit({
        departmentSlug,
        monthSlug,
        rosterId: useCustom ? null : rosterId,
        total: Number(total),
        note,
        receiptUrl,
        paymentDate,
        allocations: rows.map((row) => allocationPayload(row)),
        register: useCustom ? { full_name: customName.trim(), email: joinEmail.trim(), phone: joinPhone.trim() } : null,
      });
      setDone(result);
      try {
        await sendDepartmentContributionEmails({
          departmentName: data.department.name,
          fullName: result.full_name,
          email: result.email,
          phone: result.phone,
          amount: result.total,
          paymentDate: result.payment_date || paymentDate,
          note,
          receiptUrl: result.receipt_url || receiptUrl,
          allocations: result.allocations || [],
          registered: Boolean(result.registered),
          monthSlug: result.allocations?.[0]?.month_slug || monthSlug,
          departmentSlug,
          adminEmail: settings.notificationEmail,
          secondaryEmails: settings.secondaryNotificationEmails,
        });
      } catch (emailErr) {
        console.warn("Contribution email failed:", emailErr.message);
      }
      toast.success("Thank you — your contribution was recorded.");
      await load();
      setRosterId("");
      setCustomName("");
      setJoinEmail("");
      setJoinPhone("");
      setUseCustom(false);
      setTotal("");
      setNote("");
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
    return <div className="min-h-[60vh] flex items-center justify-center text-gray-500">Loading contribution form…</div>;
  }
  if (!data?.month) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 px-4">
        <p className="text-gray-600 text-center max-w-md">{loadError || "This contribution link was not found."}</p>
        <Button asChild variant="outline"><Link to="/">Go home</Link></Button>
      </div>
    );
  }

  const doneLines = describeAllocationLines(done?.allocations || []);

  return (
    <div className={`min-h-screen bg-gradient-to-br ${accent.page}`} data-testid="department-contribute-page">
      <section className="py-12 md:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }} className="text-center mb-8">
            <Badge className={`${accent.badge} mb-3`}>{data.department.name}</Badge>
            <h1 className="text-3xl md:text-4xl font-bold text-gray-900 flex items-center justify-center gap-2">
              <Wallet className="h-8 w-8" /> {data.month.label}
            </h1>
            <p className="text-gray-600 mt-3 leading-relaxed max-w-2xl mx-auto">
              {data.month.intro || data.department.description || "Confirm your contribution after sending your payment."}
            </p>
          </motion.div>

          <AnimatePresence>
            {done && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Card className="mb-6 border-0 shadow-md bg-green-50">
                  <CardContent className="p-5 flex items-start gap-3">
                    <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-green-900">Recorded — thank you, {done.full_name}!</p>
                      <p className="text-sm text-green-800 mt-1">{money(done.total)} applied</p>
                      {done.registered && (
                        <p className="text-sm text-green-800 mt-2">
                          You are on the {data.department.name} list now. Next time, select your name. A welcome email and a payment confirmation were sent to {done.email}.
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
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.05 }}>
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6 md:p-8">
                <form onSubmit={submit} className="space-y-6">
                  <div className="relative flex rounded-full bg-gray-100 p-1 text-sm">
                    {["Select my name", "Type my name"].map((label, index) => {
                      const active = index === 0 ? !useCustom : useCustom;
                      return (
                        <button
                          key={label}
                          type="button"
                          className="relative flex-1 rounded-full px-3 py-2 font-semibold"
                          onClick={() => setUseCustom(index === 1)}
                        >
                          {active && (
                            <motion.span layoutId="name-mode" className={`absolute inset-0 rounded-full ${accent.button.split(" ")[0]}`} />
                          )}
                          <span className={`relative ${active ? "text-white" : "text-gray-600"}`}>{label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <AnimatePresence mode="wait">
                    {!useCustom ? (
                      <motion.div key="select" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 8 }} className="space-y-2">
                        <Label htmlFor="member">Your name *</Label>
                        <select
                          id="member"
                          required
                          value={rosterId}
                          onChange={(event) => setRosterId(event.target.value)}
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
                          Names come from the {data.department.roster_team || data.department.name} registration list. Months you have already settled are hidden.
                        </p>
                      </motion.div>
                    ) : (
                      <motion.div key="type" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} className={`space-y-4 rounded-2xl border p-4 ${accent.panel}`}>
                        <div>
                          <p className="text-sm font-semibold text-gray-900">Join {data.department.name}</p>
                          <p className="text-xs text-gray-600 mt-1">Fill these once with your payment. Your name is saved for next time.</p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="customName">Full name *</Label>
                          <Input id="customName" required value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="Full name" aria-invalid={Boolean(registrationFields.name)} />
                          {registrationFields.name ? <p className="text-xs text-amber-800">{registrationFields.name}</p> : null}
                          {listedMember && (
                            <div className="rounded-lg bg-white border border-amber-200 px-3 py-2 text-sm text-amber-900">
                              <p>{listedMember.full_name} is already on the list.</p>
                              <button type="button" className="mt-1 font-semibold text-amber-800 hover:underline" onClick={() => { setUseCustom(false); setRosterId(listedMember.id); }}>
                                Select this name instead
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="grid sm:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="joinEmail">Email *</Label>
                            <Input id="joinEmail" type="email" required value={joinEmail} onChange={(event) => setJoinEmail(event.target.value)} placeholder="you@email.com" aria-invalid={Boolean(registrationFields.email)} />
                            {registrationFields.email ? <p className="text-xs text-amber-800">{registrationFields.email}</p> : null}
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="joinPhone">Phone *</Label>
                            <Input id="joinPhone" type="tel" required value={joinPhone} onChange={(event) => setJoinPhone(event.target.value)} placeholder="080…" aria-invalid={Boolean(registrationFields.phone)} />
                            {registrationFields.phone ? <p className="text-xs text-amber-800">{registrationFields.phone}</p> : null}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <ContributionMonthSplit
                    months={monthOptions}
                    total={total}
                    onTotalChange={setTotal}
                    selectedIds={selectedIds}
                    onToggle={(id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
                    amounts={amounts}
                    onAmountChange={(id, value) => setAmounts((current) => ({ ...current, [id]: value }))}
                    tone={tone}
                  />

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="paymentDate">Payment date *</Label>
                      <Input id="paymentDate" type="date" required value={paymentDate} max={new Date().toISOString().slice(0, 10)} onChange={(event) => setPaymentDate(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="note">Note (optional)</Label>
                      <Textarea id="note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Payment reference or note" />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Receipt (optional)</Label>
                    <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 p-4">
                      {receiptUrl ? (
                        <div className="flex items-center justify-between gap-3">
                          <a href={receiptUrl} target="_blank" rel="noreferrer" className="text-sm hover:underline truncate">{receiptName || "View receipt"}</a>
                          <Button type="button" size="sm" variant="outline" onClick={() => { setReceiptUrl(""); setReceiptName(""); }}>
                            <X className="h-3.5 w-3.5 mr-1" /> Remove
                          </Button>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center gap-2 cursor-pointer text-center">
                          <FileUp className="h-6 w-6" />
                          <span className="text-sm font-medium text-gray-700">{uploading ? "Uploading…" : "Upload payment receipt"}</span>
                          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,.pdf,application/pdf" className="hidden" disabled={uploading} onChange={async (event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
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
                          }} />
                        </label>
                      )}
                    </div>
                  </div>

                  <Button type="submit" disabled={!formReady || submitting || uploading} className={`w-full h-11 text-white disabled:bg-gray-300 disabled:text-gray-500 ${accent.button}`}>
                    {submitting ? "Submitting…" : useCustom ? "Register and confirm contribution" : "Confirm contribution"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </motion.div>

          {data.month.report_public && (
            <p className="text-center text-sm text-gray-500 mt-6">
              <Link to={`/contribute/${departmentSlug}/${monthSlug}/report`} className="hover:underline">View this month’s report</Link>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
