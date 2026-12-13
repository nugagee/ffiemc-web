import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Copy, ExternalLink, Plus, RefreshCw, Share2, Trash2, Wallet } from "lucide-react";
import { authApi, formatApiError } from "../../../lib/api";
import { useAuth } from "../../../context/AuthContext";
import { AUDIENCE_TEAMS } from "../../../data/audienceCatalog";
import { PageToolbar } from "../../../components/admin/PageToolbar";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Textarea } from "../../../components/ui/textarea";
import { Badge } from "../../../components/ui/badge";
import { Card, CardContent } from "../../../components/ui/card";
import { Switch } from "../../../components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { useConfirmDialog } from "../../../components/admin/ConfirmDialog";
import { ContributionMonthSplit } from "../../../components/media/ContributionMonthSplit";
import MediaContributionAnalytics from "../../../components/media/MediaContributionAnalytics";
import {
  allocationPayload,
  formatContributionShareLine,
  isMissingDatabaseFunction,
  paymentMonthChoices,
  validateContributionPayment,
  registrationFieldMessages,
  validateMediaTeamRegistration,
  validateSplitAllocations,
} from "../../../lib/mediaContributions";

const money = (n) => `₦${Number(n || 0).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function buildDepartmentShareText({ department, month, payments, commitments, people }) {
  const monthPayments = (payments || []).filter((row) => row.month_id === month.id);
  const monthCommitments = (commitments || []).filter((row) => row.month_id === month.id);
  const paidIds = new Set(monthPayments.map((row) => row.roster_id).filter(Boolean));
  const unpaid = (people || []).filter((person) => !paidIds.has(person.id));
  const lines = [
    `📊 *${department?.name || "Department"} — ${month.label}*`,
    "",
    `Total raised: *${money(month.total_raised)}*`,
    `Contributions: ${month.contribution_count || monthPayments.length}`,
    `Paid members: ${month.paid_roster_count || 0}/${month.active_roster_count || 0}`,
    `Commitments: ${money(month.commitments_total)}`,
    `Balance: ${money(month.balance)}`,
    "",
    "*Contributions*",
  ];
  if (monthPayments.length) monthPayments.forEach((row) => lines.push(formatContributionShareLine(row, { money })));
  else lines.push("• None yet");
  if (monthCommitments.length) {
    lines.push("", "*Commitments*");
    monthCommitments.forEach((item) => lines.push(`• ${item.title} — ${money(item.amount)} (${item.status})`));
  }
  if (unpaid.length) {
    lines.push("", "*Still outstanding*");
    unpaid.forEach((person) => lines.push(`• ${person.full_name}`));
  }
  lines.push("", `Full report: ${window.location.origin}/contribute/${department.slug}/${month.slug}/report`);
  return lines.join("\n");
}

export default function DepartmentContributionsPage() {
  const { can } = useAuth();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const canEdit = can("department_contributions", "edit");
  const canDelete = can("department_contributions", "delete");
  const [departments, setDepartments] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [monthFilter, setMonthFilter] = useState("");
  const [tab, setTab] = useState("analytics");
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [editingPayment, setEditingPayment] = useState(null);
  const [editForm, setEditForm] = useState({ roster_id: "", amount: "", note: "", receipt_url: "", payment_date: "", month_id: "" });
  const [commitDialog, setCommitDialog] = useState(false);
  const [editingCommit, setEditingCommit] = useState(null);
  const [commitForm, setCommitForm] = useState({ title: "", description: "", amount: "", status: "planned" });
  const [personDialog, setPersonDialog] = useState(false);
  const [editingPerson, setEditingPerson] = useState(null);
  const [personForm, setPersonForm] = useState({ full_name: "", email: "", phone: "", role_label: "Member", is_active: true });
  const [deptDialog, setDeptDialog] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: "", slug: "", roster_team: "Youth", description: "", accent: "amber", is_active: true });
  const [monthDialog, setMonthDialog] = useState(false);
  const [editingMonth, setEditingMonth] = useState(null);
  const [monthForm, setMonthForm] = useState({
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    label: "",
    intro: "",
    target_amount: "",
    is_open: true,
    report_public: true,
  });
  const [payDialog, setPayDialog] = useState(false);
  const [useCustom, setUseCustom] = useState(false);
  const [rosterId, setRosterId] = useState("");
  const [customName, setCustomName] = useState("");
  const [joinEmail, setJoinEmail] = useState("");
  const [joinPhone, setJoinPhone] = useState("");
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [calendar, setCalendar] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [amounts, setAmounts] = useState({});
  const [saving, setSaving] = useState(false);

  const loadDepartments = useCallback(async () => {
    const rows = await authApi.listContributionDepartments();
    const list = Array.isArray(rows) ? rows : [];
    setDepartments(list);
    setSelectedId((current) => current || list.find((item) => item.slug === "youth")?.id || list[0]?.id || "");
  }, []);

  const loadWorkspace = useCallback(async (id) => {
    if (!id) {
      setWorkspace(null);
      return;
    }
    const data = await authApi.getDepartmentContributionWorkspace(id);
    setWorkspace(data);
    const months = Array.isArray(data?.months) ? data.months : [];
    setMonthFilter((current) => current || months[0]?.id || "");
  }, []);

  useEffect(() => {
    loadDepartments()
      .catch((err) => toast.error(formatApiError(err.message) || "Could not load departments"))
      .finally(() => setLoading(false));
  }, [loadDepartments]);

  const loadAnalytics = useCallback(async (id) => {
    if (!id) {
      setAnalytics(null);
      return;
    }
    setAnalyticsLoading(true);
    try {
      setAnalytics(await authApi.getDepartmentContributionAnalytics(id));
    } catch (err) {
      if (!isMissingDatabaseFunction(err)) {
        toast.error(formatApiError(err.message) || "Could not load analytics");
      }
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    loadWorkspace(selectedId).catch((err) => toast.error(formatApiError(err.message) || "Could not load this department"));
    loadAnalytics(selectedId);
  }, [selectedId, loadWorkspace, loadAnalytics]);

  const department = workspace?.department;
  const months = useMemo(() => workspace?.months || [], [workspace]);
  const roster = workspace?.people || [];
  const people = roster.filter((person) => person.is_active);
  const payments = (workspace?.payments || []).filter((row) => !monthFilter || row.month_id === monthFilter);
  const commitments = (workspace?.commitments || []).filter((row) => !monthFilter || row.month_id === monthFilter);
  const anchor = months.find((month) => month.id === monthFilter) || months[0];
  const purse = useMemo(() => months.reduce((sum, month) => {
    const raised = Number(month.total_raised || 0);
    const committed = Number(month.commitments_total || 0);
    return { raised: sum.raised + raised, commitments: sum.commitments + committed, balance: sum.balance + raised - committed };
  }, { raised: 0, commitments: 0, balance: 0 }), [months]);
  const editReady = editingPayment
    && validateContributionPayment({
      team_member_id: editForm.roster_id,
      full_name: editForm.full_name,
      amount: editForm.amount,
      payment_date: editForm.payment_date,
      receipt_url: editForm.receipt_url,
      month_id: editForm.month_id,
    }).length === 0
    && Boolean(editForm.payment_date);

  useEffect(() => {
    if (!payDialog || !department || !anchor) return undefined;
    const handle = window.setTimeout(async () => {
      try {
        const result = await authApi.getPublicDepartmentPaymentCalendar({
          departmentSlug: department.slug,
          monthSlug: anchor.slug,
          rosterId: useCustom ? null : rosterId || null,
        });
        setCalendar(Array.isArray(result?.months) ? result.months : []);
      } catch (err) {
        if (!isMissingDatabaseFunction(err)) toast.error(formatApiError(err.message) || "Could not load months");
      }
    }, useCustom ? 300 : 0);
    return () => window.clearTimeout(handle);
  }, [payDialog, department, anchor, rosterId, useCustom]);

  const monthOptions = useMemo(
    () => paymentMonthChoices(calendar, anchor, { ahead: 3, hideSettled: useCustom ? customName.trim().length >= 2 : Boolean(rosterId) }),
    [calendar, anchor, useCustom, customName, rosterId]
  );
  const payRows = monthOptions.filter((month) => selectedIds.includes(month.id)).map((month) => ({
    monthId: month.id, year: month.year, month: month.month, amount: amounts[month.id],
  }));
  const registrationFields = useCustom
    ? registrationFieldMessages({ full_name: customName, email: joinEmail, phone: joinPhone, role_label: "Member" })
    : { name: "", email: "", phone: "", role: "" };
  const registrationErrors = useCustom
    ? validateMediaTeamRegistration({ full_name: customName, email: joinEmail, phone: joinPhone, role_label: "Member" })
    : [];
  const payReady = (useCustom ? registrationErrors.length === 0 : Boolean(rosterId))
    && Boolean(paymentDate)
    && validateSplitAllocations({ total, rows: payRows }).length === 0;

  const saveDepartment = async () => {
    setSaving(true);
    try {
      const saved = await authApi.upsertContributionDepartment(null, deptForm);
      toast.success("Department saved");
      setDeptDialog(false);
      await loadDepartments();
      setSelectedId(saved.id);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save department");
    } finally {
      setSaving(false);
    }
  };

  const openNewMonth = () => {
    setEditingMonth(null);
    setMonthForm({
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
      label: "",
      intro: "",
      target_amount: "",
      is_open: true,
      report_public: true,
    });
    setMonthDialog(true);
  };

  const openEditMonth = (month) => {
    setEditingMonth(month);
    setMonthForm({
      year: month.year,
      month: month.month,
      label: month.label || "",
      intro: month.intro || "",
      target_amount: month.target_amount ?? "",
      is_open: month.is_open !== false,
      report_public: month.report_public !== false,
    });
    setMonthDialog(true);
  };

  const saveMonth = async () => {
    setSaving(true);
    try {
      await authApi.upsertDepartmentContributionMonth(editingMonth?.id || null, {
        department_id: selectedId,
        year: Number(monthForm.year),
        month: Number(monthForm.month),
        label: monthForm.label,
        intro: monthForm.intro,
        target_amount: monthForm.target_amount === "" ? null : monthForm.target_amount,
        is_open: monthForm.is_open,
        report_public: monthForm.report_public,
      });
      toast.success(editingMonth ? "Month updated" : "Month ready");
      setMonthDialog(false);
      setEditingMonth(null);
      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save month");
    } finally {
      setSaving(false);
    }
  };

  const copyWhatsAppReport = async (month) => {
    try {
      const text = buildDepartmentShareText({
        department,
        month,
        payments: workspace?.payments || [],
        commitments: workspace?.commitments || [],
        people,
      });
      await navigator.clipboard.writeText(text);
      toast.success("WhatsApp report copied");
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not copy the report");
    }
  };

  const openPerson = (person = null) => {
    setEditingPerson(person);
    setPersonForm({
      full_name: person?.full_name || "",
      email: person?.email || "",
      phone: person?.phone || "",
      role_label: person?.role_label || "Member",
      is_active: person ? person.is_active !== false : true,
    });
    setPersonDialog(true);
  };

  const savePerson = async () => {
    if (String(personForm.full_name || "").trim().length < 2) return;
    setSaving(true);
    try {
      await authApi.upsertDepartmentRosterMember(selectedId, editingPerson?.id || null, personForm);
      toast.success(editingPerson ? "Person updated" : "Person added");
      setPersonDialog(false);
      setEditingPerson(null);
      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save this person");
    } finally {
      setSaving(false);
    }
  };

  const savePayment = async () => {
    setSaving(true);
    try {
      await authApi.recordDepartmentContributionSplit({
        department_id: selectedId,
        roster_id: useCustom ? null : rosterId,
        total: Number(total),
        note,
        payment_date: paymentDate,
        allocations: payRows.map((row) => allocationPayload(row)),
        register: useCustom ? { full_name: customName.trim(), email: joinEmail.trim(), phone: joinPhone.trim() } : null,
      });
      toast.success("Payment recorded");
      setPayDialog(false);
      setTotal("");
      setNote("");
      setRosterId("");
      setCustomName("");
      setSelectedIds([]);
      setAmounts({});
      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not record payment");
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (row) => {
    setEditingPayment(row);
    setEditForm({
      roster_id: row.roster_id || "",
      full_name: row.full_name || "",
      amount: row.amount ?? "",
      note: row.note || "",
      receipt_url: row.receipt_url || "",
      payment_date: String(row.payment_date || row.created_at || "").slice(0, 10),
      month_id: row.month_id || "",
    });
  };

  const saveEdit = async () => {
    if (!editingPayment || !editReady) return;
    setSaving(true);
    try {
      await authApi.upsertDepartmentContribution(editingPayment.id, {
        month_id: editForm.month_id,
        roster_id: editForm.roster_id || null,
        full_name: editForm.full_name,
        amount: Number(editForm.amount),
        note: editForm.note,
        receipt_url: editForm.receipt_url,
        payment_date: editForm.payment_date,
        update_month: true,
      });
      toast.success("Payment updated");
      setEditingPayment(null);
      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not update payment");
    } finally {
      setSaving(false);
    }
  };

  const saveCommitment = async () => {
    if (!anchor) return;
    setSaving(true);
    try {
      await authApi.upsertDepartmentCommitment(editingCommit?.id || null, {
        month_id: anchor.id,
        title: commitForm.title,
        description: commitForm.description,
        amount: commitForm.amount,
        status: commitForm.status,
      });
      toast.success("Commitment saved");
      setCommitDialog(false);
      setEditingCommit(null);
      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save commitment");
    } finally {
      setSaving(false);
    }
  };

  const publicPath = department && anchor ? `/contribute/${department.slug}/${anchor.slug}` : "";

  return (
    <div data-testid="department-contributions-page" className="space-y-6">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Department contributions</h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">Youth and any later department share one payment link, roster, and monthly record.</p>
        </div>
        {canEdit && (
          <Button className="bg-amber-600 hover:bg-amber-700" onClick={() => setDeptDialog(true)}>
            <Plus className="h-4 w-4 mr-1" /> New department
          </Button>
        )}
      </div>

      {loading ? <p className="text-sm text-gray-500">Loading…</p> : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {departments.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setSelectedId(item.id); setMonthFilter(""); }}
              className={`relative rounded-full px-4 py-2 text-sm font-semibold ${selectedId === item.id ? "text-white" : "bg-white text-gray-700 border"}`}
            >
              {selectedId === item.id && <motion.span layoutId="dept-pill" className="absolute inset-0 rounded-full bg-amber-600" />}
              <span className="relative">{item.name}</span>
            </button>
          ))}
        </div>
      )}

      {department && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Wallet className="h-5 w-5 text-amber-700" />
                  <h2 className="text-xl font-semibold">{department.name}</h2>
                  <Badge variant="outline">{department.roster_team || "No registration filter"}</Badge>
                </div>
                <p className="text-sm text-gray-600 mt-2 max-w-2xl">{department.description}</p>
                {publicPath && (
                  <p className="text-sm mt-3">
                    <Link className="text-amber-700 hover:underline" to={publicPath}>{publicPath}</Link>
                    <button type="button" className="ml-2 text-gray-400 hover:text-gray-700" onClick={() => { navigator.clipboard.writeText(window.location.origin + publicPath); toast.success("Link copied"); }}>
                      <Copy className="h-3.5 w-3.5 inline" />
                    </button>
                  </p>
                )}
              </div>
              <Button variant="outline" onClick={() => loadWorkspace(selectedId)}>
                <RefreshCw className="h-4 w-4 mr-1" /> Refresh roster
              </Button>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-md bg-gradient-to-br from-emerald-700 to-emerald-800 text-white">
            <div className="p-5 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-white/75 font-semibold flex items-center gap-2">
                  <Wallet className="h-4 w-4" /> Purse balance
                </p>
                <p className="text-3xl font-bold mt-2">{money(purse.balance)}</p>
                <p className="text-sm text-white/80 mt-1">Overall total left after commitments, across every month.</p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm min-w-[16rem]">
                <div className="rounded-xl bg-white/10 px-3 py-2">
                  <p className="text-xs text-white/70">Raised</p>
                  <p className="font-semibold">{money(purse.raised)}</p>
                </div>
                <div className="rounded-xl bg-white/10 px-3 py-2">
                  <p className="text-xs text-white/70">Commitments</p>
                  <p className="font-semibold">{money(purse.commitments)}</p>
                </div>
              </div>
            </div>
          </Card>

          <PageToolbar
            left={[
              ["analytics", "Analytics"],
              ["months", "Months"],
              ["people", `People (${people.length})`],
              ["audit", "Month audit"],
            ].map(([id, label]) => (
              <Button key={id} size="sm" variant={tab === id ? "default" : "outline"} className={tab === id ? "bg-amber-600 hover:bg-amber-700" : ""} onClick={() => setTab(id)}>{label}</Button>
            ))}
            right={canEdit ? (
              tab === "people" ? (
                <Button className="bg-amber-600 hover:bg-amber-700" onClick={() => openPerson()}>
                  <Plus className="h-4 w-4 mr-1" /> Add person
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={openNewMonth}>New month</Button>
                  <Button className="bg-amber-600 hover:bg-amber-700" onClick={() => setPayDialog(true)} disabled={!anchor}>Add payment</Button>
                </div>
              )
            ) : null}
          />

          <AnimatePresence mode="wait">
            {tab === "analytics" && (
              <motion.div key="analytics" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                {analytics ? (
                  <MediaContributionAnalytics
                    data={analytics}
                    loading={analyticsLoading}
                    onRefresh={() => loadAnalytics(selectedId)}
                  />
                ) : (
                  <Card className="border-0 shadow-sm"><CardContent className="p-6 text-sm text-gray-500">{analyticsLoading ? "Loading analytics…" : "Run the latest department SQL, then refresh, to open the full analytics."}</CardContent></Card>
                )}
              </motion.div>
            )}
            {tab === "months" && (
              <motion.div key="months" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {months.map((month) => (
                  <Card key={month.id} className="border-0 shadow-sm">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-gray-900">{month.label}</p>
                          <p className="text-xs text-gray-500">/contribute/{department.slug}/{month.slug}</p>
                        </div>
                        <Badge variant="outline">{month.is_open ? "Open" : "Closed"}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div className="rounded-lg bg-emerald-50 px-3 py-2">
                          <p className="text-xs text-emerald-800">Raised</p>
                          <p className="font-semibold">{money(month.total_raised)}</p>
                        </div>
                        <div className="rounded-lg bg-amber-50 px-3 py-2">
                          <p className="text-xs text-amber-800">Commitments</p>
                          <p className="font-semibold">{money(month.commitments_total)}</p>
                        </div>
                      </div>
                      <p className="text-xs text-gray-500">Paid {month.paid_roster_count || 0} of {month.active_roster_count || 0} · Left {money(month.balance)}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => { setMonthFilter(month.id); setTab("audit"); }}>Open audit</Button>
                        <Button size="sm" variant="outline" asChild>
                          <a href={`/contribute/${department.slug}/${month.slug}/report`} target="_blank" rel="noreferrer">
                            <ExternalLink className="h-3.5 w-3.5 mr-1" /> Report
                          </a>
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => copyWhatsAppReport(month)}>
                          <Share2 className="h-3.5 w-3.5 mr-1" /> WhatsApp
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/contribute/${department.slug}/${month.slug}`); toast.success("Link copied"); }}><Copy className="h-3.5 w-3.5" /></Button>
                        {canEdit && <Button size="sm" variant="outline" onClick={() => openEditMonth(month)}>Edit</Button>}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </motion.div>
            )}
            {tab === "people" && (
              <motion.div key="people" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Card className="overflow-hidden border-0 shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 text-left text-gray-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">Name</th>
                          <th className="px-4 py-3 font-medium">Role</th>
                          <th className="px-4 py-3 font-medium">Contact</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 font-medium" />
                        </tr>
                      </thead>
                      <tbody>
                        {roster.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-10 text-center text-gray-500">
                              No one matches {department.roster_team || "this department"} yet. Add someone, or they can register from the payment form.
                            </td>
                          </tr>
                        ) : roster.map((person) => (
                          <tr key={person.id} className={`border-t ${person.is_active ? "" : "opacity-50 bg-gray-50"}`}>
                            <td className="px-4 py-3">
                              <p className="font-medium text-gray-900">{person.full_name}</p>
                              <p className="text-xs text-gray-400">{person.source === "registration" ? "From registration" : "Added on the payment form"}</p>
                            </td>
                            <td className="px-4 py-3 text-gray-600">{person.role_label || "Member"}</td>
                            <td className="px-4 py-3 text-gray-500">{[person.email, person.phone].filter(Boolean).join(" · ") || "—"}</td>
                            <td className="px-4 py-3">
                              <Badge className={person.is_active ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-600"}>
                                {person.is_active ? "Active" : "Inactive"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                              {canEdit && (
                                <Button size="sm" variant="outline" onClick={() => openPerson(person)}>Edit</Button>
                              )}
                              {canDelete && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-red-600"
                                  onClick={async () => {
                                    const ok = await confirm({
                                      title: "Remove this person?",
                                      description: `${person.full_name} will leave the payment list. Payments already recorded stay in the month audit.`,
                                      confirmLabel: "Remove",
                                      variant: "danger",
                                    });
                                    if (!ok) return;
                                    try {
                                      await authApi.deleteDepartmentRosterMember(person.id);
                                      toast.success("Removed");
                                      await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
                                    } catch (err) {
                                      toast.error(formatApiError(err.message) || "Could not remove this person");
                                    }
                                  }}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </motion.div>
            )}
            {tab === "audit" && (
              <motion.div key="audit" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <select className="h-10 rounded-md border bg-white px-3 text-sm" value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)}>
                    {months.map((month) => <option key={month.id} value={month.id}>{month.label}</option>)}
                  </select>
                  {anchor && (
                    <>
                      <Button size="sm" variant="outline" asChild>
                        <a href={`/contribute/${department.slug}/${anchor.slug}/report`} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3.5 w-3.5 mr-1" /> Open report
                        </a>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => copyWhatsAppReport(anchor)}>
                        <Share2 className="h-3.5 w-3.5 mr-1" /> Copy WhatsApp report
                      </Button>
                      {canEdit && <Button size="sm" variant="outline" onClick={() => openEditMonth(anchor)}>Edit month</Button>}
                    </>
                  )}
                </div>
                {anchor && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {[
                      ["Raised", money(anchor.total_raised)],
                      ["Paid roster", `${anchor.paid_roster_count || 0}/${anchor.active_roster_count || 0}`],
                      ["Commitments", money(anchor.commitments_total)],
                      ["Balance", money(anchor.balance)],
                    ].map(([label, value]) => (
                      <Card key={label} className="border-0 shadow-sm"><CardContent className="p-4"><p className="text-xs text-gray-500">{label}</p><p className="text-lg font-semibold mt-1">{value}</p></CardContent></Card>
                    ))}
                  </div>
                )}
                <Card className="border-0 shadow-sm overflow-hidden">
                  <div className="px-4 py-3 border-b text-sm font-semibold">Payments</div>
                  <div className="divide-y">
                    {payments.length === 0 && <p className="p-5 text-sm text-gray-500">No payments for this month yet.</p>}
                    {payments.map((row) => (
                      <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div>
                          <p className="font-medium text-gray-900">{row.full_name}</p>
                          <p className="text-xs text-gray-500">{row.payment_date || ""} · {row.source === "admin" ? "Added by admin" : "Payment link"}{row.split_total ? ` · part of ${money(row.split_total)}` : ""}</p>
                        </div>
                        <div className="text-right space-y-1">
                          <p className="font-semibold">{money(row.amount)}</p>
                          <div className="flex justify-end gap-3">
                            {canEdit && <button type="button" className="text-xs text-amber-700 hover:underline" onClick={() => openEdit(row)}>Edit</button>}
                            {canDelete && (
                              <button type="button" className="text-xs text-gray-400 hover:text-red-600" onClick={async () => {
                                const ok = await confirm({ title: "Remove payment?", description: `${row.full_name} · ${money(row.amount)}`, confirmLabel: "Remove", variant: "danger" });
                                if (!ok) return;
                                await authApi.deleteDepartmentContribution(row.id);
                                toast.success("Removed");
                                await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
                              }}>Remove</button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card className="border-0 shadow-sm">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold">Commitments</p>
                      {canEdit && anchor && (
                        <Button size="sm" variant="outline" onClick={() => { setEditingCommit(null); setCommitForm({ title: "", description: "", amount: "", status: "planned" }); setCommitDialog(true); }}>Add</Button>
                      )}
                    </div>
                    {commitments.length === 0 && <p className="text-sm text-gray-500">Nothing is committed for this month yet.</p>}
                    {commitments.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-3 border-t pt-3">
                        <div>
                          <p className="font-medium">{item.title}</p>
                          <p className="text-xs text-gray-500 capitalize">{item.status}{item.description ? ` · ${item.description}` : ""}</p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold">{money(item.amount)}</p>
                          <div className="flex justify-end gap-3">
                            {canEdit && <button type="button" className="text-xs text-amber-700 hover:underline" onClick={() => { setEditingCommit(item); setCommitForm({ title: item.title, description: item.description || "", amount: item.amount, status: item.status }); setCommitDialog(true); }}>Edit</button>}
                            {canDelete && <button type="button" className="text-xs text-gray-400 hover:text-red-600" onClick={async () => {
                              const ok = await confirm({ title: "Remove commitment?", description: item.title, confirmLabel: "Remove", variant: "danger" });
                              if (!ok) return;
                              await authApi.deleteDepartmentCommitment(item.id);
                              await Promise.all([loadWorkspace(selectedId), loadAnalytics(selectedId)]);
                            }}>Remove</button>}
                          </div>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}

      <Dialog open={deptDialog} onOpenChange={setDeptDialog}>
        <DialogContent>
          <DialogHeader><DialogTitle>New department contribution</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Name</Label><Input value={deptForm.name} onChange={(event) => setDeptForm({ ...deptForm, name: event.target.value })} placeholder="Youth" /></div>
            <div className="space-y-1.5"><Label>Link name</Label><Input value={deptForm.slug} onChange={(event) => setDeptForm({ ...deptForm, slug: event.target.value })} placeholder="youth" /></div>
            <div className="space-y-1.5">
              <Label>Registration list</Label>
              <select className="w-full h-10 rounded-md border px-3 text-sm" value={deptForm.roster_team} onChange={(event) => setDeptForm({ ...deptForm, roster_team: event.target.value })}>
                <option value="">Do not filter a team</option>
                {AUDIENCE_TEAMS.map((team) => <option key={team} value={team}>{team}</option>)}
              </select>
              <p className="text-xs text-gray-500">The public dropdown shows church registrations whose team matches this.</p>
            </div>
            <div className="space-y-1.5"><Label>Short description</Label><Textarea rows={3} value={deptForm.description} onChange={(event) => setDeptForm({ ...deptForm, description: event.target.value })} /></div>
            <div className="space-y-1.5">
              <Label>Colour</Label>
              <select className="w-full h-10 rounded-md border px-3 text-sm" value={deptForm.accent} onChange={(event) => setDeptForm({ ...deptForm, accent: event.target.value })}>
                {["amber", "red", "emerald", "sky", "violet"].map((color) => <option key={color} value={color}>{color}</option>)}
              </select>
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-sm">Active</span>
              <Switch checked={deptForm.is_active} onCheckedChange={(value) => setDeptForm({ ...deptForm, is_active: Boolean(value) })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeptDialog(false)}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700" disabled={saving} onClick={saveDepartment}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={monthDialog} onOpenChange={(open) => { setMonthDialog(open); if (!open) setEditingMonth(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingMonth ? "Edit month" : "Open a contribution month"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Year</Label><Input type="number" value={monthForm.year} disabled={Boolean(editingMonth)} onChange={(event) => setMonthForm({ ...monthForm, year: event.target.value })} /></div>
            <div className="space-y-1.5">
              <Label>Month</Label>
              <select className="w-full h-10 rounded-md border px-3 text-sm disabled:opacity-60" value={monthForm.month} disabled={Boolean(editingMonth)} onChange={(event) => setMonthForm({ ...monthForm, month: Number(event.target.value) })}>
                {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1.5"><Label>Label</Label><Input value={monthForm.label} placeholder={`${MONTHS[Number(monthForm.month) - 1] || ""} ${monthForm.year}`} onChange={(event) => setMonthForm({ ...monthForm, label: event.target.value })} /></div>
          <div className="space-y-1.5"><Label>Target amount (₦)</Label><Input type="number" value={monthForm.target_amount} onChange={(event) => setMonthForm({ ...monthForm, target_amount: event.target.value })} /></div>
          <div className="space-y-1.5"><Label>Intro on the form</Label><Textarea rows={3} value={monthForm.intro} onChange={(event) => setMonthForm({ ...monthForm, intro: event.target.value })} /></div>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2">
            <span className="text-sm">Accept public payments</span>
            <Switch checked={monthForm.is_open} onCheckedChange={(value) => setMonthForm({ ...monthForm, is_open: Boolean(value) })} />
          </div>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2">
            <span className="text-sm">Public shareable report</span>
            <Switch checked={monthForm.report_public} onCheckedChange={(value) => setMonthForm({ ...monthForm, report_public: Boolean(value) })} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setMonthDialog(false); setEditingMonth(null); }}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700" disabled={saving} onClick={saveMonth}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={payDialog} onOpenChange={setPayDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add a payment</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2 text-sm">
              <button type="button" className={`flex-1 rounded-full px-3 py-2 font-semibold ${!useCustom ? "bg-amber-600 text-white" : "bg-gray-100"}`} onClick={() => setUseCustom(false)}>From the list</button>
              <button type="button" className={`flex-1 rounded-full px-3 py-2 font-semibold ${useCustom ? "bg-amber-600 text-white" : "bg-gray-100"}`} onClick={() => setUseCustom(true)}>New name</button>
            </div>
            {!useCustom ? (
              <select className="w-full h-10 rounded-md border px-3 text-sm" value={rosterId} onChange={(event) => setRosterId(event.target.value)}>
                <option value="">Select a person…</option>
                {people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
              </select>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="new-person-name">Full name</Label>
                  <Input id="new-person-name" value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="Full name" />
                  {registrationFields.name ? <p className="text-xs text-amber-800">{registrationFields.name}</p> : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-person-email">Email</Label>
                  <Input id="new-person-email" type="email" value={joinEmail} onChange={(event) => setJoinEmail(event.target.value)} placeholder="name@email.com" aria-invalid={Boolean(registrationFields.email)} />
                  {registrationFields.email ? <p className="text-xs text-amber-800">{registrationFields.email}</p> : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-person-phone">Phone</Label>
                  <Input id="new-person-phone" type="tel" value={joinPhone} onChange={(event) => setJoinPhone(event.target.value)} placeholder="080…" aria-invalid={Boolean(registrationFields.phone)} />
                  {registrationFields.phone ? <p className="text-xs text-amber-800">{registrationFields.phone}</p> : null}
                </div>
              </div>
            )}
            <ContributionMonthSplit
              months={monthOptions}
              total={total}
              onTotalChange={setTotal}
              selectedIds={selectedIds}
              onToggle={(id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
              amounts={amounts}
              onAmountChange={(id, value) => setAmounts((current) => ({ ...current, [id]: value }))}
              tone={department?.accent || "amber"}
            />
            <div className="space-y-1.5">
              <Label>Payment date</Label>
              <Input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />
            </div>
            <Textarea rows={2} placeholder="Note (optional)" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(false)}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 disabled:text-gray-500" disabled={!payReady || saving} onClick={savePayment}>Save payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingPayment)} onOpenChange={(open) => { if (!open) setEditingPayment(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit payment</DialogTitle></DialogHeader>
          {editingPayment && (
            <div className="space-y-3">
              <p className="text-xs text-gray-500">
                {editingPayment.source === "admin" ? "Added by admin" : "Via payment link"}
                {editingPayment.updated_at ? ` · last saved ${new Date(editingPayment.updated_at).toLocaleString()}` : ""}
                {editingPayment.payment_batch_id ? ` · one slice of ${money(editingPayment.split_total)}` : ""}
              </p>
              <div className="space-y-1.5">
                <Label>Month</Label>
                <select className="w-full h-10 rounded-md border px-3 text-sm" value={editForm.month_id} onChange={(event) => setEditForm({ ...editForm, month_id: event.target.value })}>
                  {months.map((month) => <option key={month.id} value={month.id}>{month.label}</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>Person</Label>
                <select
                  className="w-full h-10 rounded-md border px-3 text-sm"
                  value={editForm.roster_id}
                  onChange={(event) => {
                    const person = people.find((item) => item.id === event.target.value);
                    setEditForm({ ...editForm, roster_id: event.target.value, full_name: person?.full_name || editForm.full_name });
                  }}
                >
                  <option value="">Keep the typed name</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
                </select>
              </div>
              {!editForm.roster_id && (
                <div className="space-y-1.5">
                  <Label>Name</Label>
                  <Input value={editForm.full_name || ""} onChange={(event) => setEditForm({ ...editForm, full_name: event.target.value })} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>Amount (₦)</Label><Input type="number" value={editForm.amount} onChange={(event) => setEditForm({ ...editForm, amount: event.target.value })} /></div>
                <div className="space-y-1.5"><Label>Payment date</Label><Input type="date" value={editForm.payment_date} onChange={(event) => setEditForm({ ...editForm, payment_date: event.target.value })} /></div>
              </div>
              <div className="space-y-1.5"><Label>Note</Label><Textarea rows={2} value={editForm.note} onChange={(event) => setEditForm({ ...editForm, note: event.target.value })} /></div>
              <div className="space-y-1.5">
                <Label>Receipt</Label>
                <Input value={editForm.receipt_url} onChange={(event) => setEditForm({ ...editForm, receipt_url: event.target.value })} placeholder="https://" />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingPayment(null)}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 disabled:text-gray-500" disabled={!editReady || saving} onClick={saveEdit}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={commitDialog} onOpenChange={setCommitDialog}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingCommit ? "Edit commitment" : "Add commitment"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Title</Label><Input value={commitForm.title} onChange={(event) => setCommitForm({ ...commitForm, title: event.target.value })} /></div>
            <div className="space-y-1.5"><Label>Description</Label><Textarea rows={2} value={commitForm.description} onChange={(event) => setCommitForm({ ...commitForm, description: event.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Amount (₦)</Label><Input type="number" value={commitForm.amount} onChange={(event) => setCommitForm({ ...commitForm, amount: event.target.value })} /></div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <select className="w-full h-10 rounded-md border px-3 text-sm" value={commitForm.status} onChange={(event) => setCommitForm({ ...commitForm, status: event.target.value })}>
                  <option value="planned">Planned</option>
                  <option value="purchased">Purchased</option>
                  <option value="achieved">Achieved</option>
                </select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCommitDialog(false)}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 disabled:text-gray-500" disabled={saving || String(commitForm.title || "").trim().length < 2} onClick={saveCommitment}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={personDialog} onOpenChange={(open) => { setPersonDialog(open); if (!open) setEditingPerson(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingPerson ? "Edit person" : "Add person"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Full name</Label>
              <Input value={personForm.full_name} onChange={(event) => setPersonForm({ ...personForm, full_name: event.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Email</Label>
                <Input value={personForm.email} onChange={(event) => setPersonForm({ ...personForm, email: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Phone</Label>
                <Input value={personForm.phone} onChange={(event) => setPersonForm({ ...personForm, phone: event.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Role label</Label>
              <Input value={personForm.role_label} onChange={(event) => setPersonForm({ ...personForm, role_label: event.target.value })} />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-sm">Active on the payment list</span>
              <Switch checked={personForm.is_active} onCheckedChange={(value) => setPersonForm({ ...personForm, is_active: Boolean(value) })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPersonDialog(false); setEditingPerson(null); }}>Cancel</Button>
            <Button className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 disabled:text-gray-500" disabled={saving || String(personForm.full_name || "").trim().length < 2} onClick={savePerson}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
