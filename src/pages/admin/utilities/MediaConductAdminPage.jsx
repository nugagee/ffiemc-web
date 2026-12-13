import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, RefreshCw } from "lucide-react";
import { authApi, formatApiError } from "../../../lib/api";
import { sendMediaConductCompletionEmail } from "../../../lib/email";
import { buildMediaConductPdf } from "../../../lib/mediaConductPdf";
import { hasDrawnSignature, resolveSignature } from "../../../lib/typedSignature";
import { useAuth } from "../../../context/AuthContext";
import { SignaturePad } from "../../../components/media/SignaturePad";
import { MediaConductDocumentEditor } from "../../../components/media/MediaConductDocumentEditor";
import { useConfirmDialog } from "../../../components/admin/ConfirmDialog";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";

const signedCount = (row) => Number(Boolean(row?.leader_signed ?? row?.leader_signature))
  + Number(Boolean(row?.pastor1_signed ?? row?.pastor1_signature))
  + Number(Boolean(row?.pastor2_signed ?? row?.pastor2_signature));

const isFullySigned = (row) => ["volunteer_signature", "leader_signature", "pastor1_signature", "pastor2_signature"]
  .every((key) => hasDrawnSignature(row?.[key]));

const countersign = (detail, nameKey, signKey, typedKey) => {
  const typed = String(detail[typedKey] || "").trim();
  return {
    name: String(detail[nameKey] || "").trim() || typed,
    signature: resolveSignature(detail[signKey], typed),
  };
};

export default function MediaConductAdminPage() {
  const { can } = useAuth();
  const canEdit = can("media_conduct", "edit");
  const canDelete = can("media_conduct", "delete");
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await authApi.listMediaConduct();
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not load submissions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = async (id) => {
    setOpenId(id);
    setDetail(null);
    try {
      setDetail(await authApi.getMediaConduct(id));
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not open this submission");
      setOpenId(null);
    }
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => [row.full_name, row.section, row.email, row.phone, row.residence, row.branch_name]
      .some((value) => String(value || "").toLowerCase().includes(needle)));
  }, [rows, query]);

  const saveSignatures = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      const leader = countersign(detail, "leader_name", "leader_signature", "leader_typed");
      const pastor1 = countersign(detail, "pastor1_name", "pastor1_signature", "pastor1_typed");
      const pastor2 = countersign(detail, "pastor2_name", "pastor2_signature", "pastor2_typed");
      const saved = await authApi.saveMediaConductSignatures(detail.id, {
        leader_name: leader.name,
        leader_signature: leader.signature,
        pastor1_name: pastor1.name,
        pastor1_signature: pastor1.signature,
        pastor2_name: pastor2.name,
        pastor2_signature: pastor2.signature,
      });
      setDetail({ ...saved, leader_typed: "", pastor1_typed: "", pastor2_typed: "" });
      if (isFullySigned(saved) && !saved.completion_emailed_at) {
        try {
          const pdfBase64 = await buildMediaConductPdf(saved);
          const sent = await sendMediaConductCompletionEmail({
            fullName: saved.full_name,
            email: saved.email,
            pdfBase64,
          });
          if (!sent?.attached) {
            throw new Error("The signed PDF was not attached. Deploy the updated send-email function, then save again.");
          }
          const mailed = await authApi.markMediaConductEmailed(saved.id);
          setDetail({ ...mailed, leader_typed: "", pastor1_typed: "", pastor2_typed: "" });
          toast.success(`Signatures saved. A signed copy was emailed to ${saved.email}.`);
        } catch (err) {
          toast.success("Signatures saved");
          toast.error(formatApiError(err.message) || "The signed copy could not be emailed. Save again to retry.");
        }
      } else {
        toast.success("Signatures saved");
      }
      await load();
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save signatures");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row) => {
    const ok = await confirm({
      title: "Remove this acknowledgment?",
      description: `${row.full_name} will be removed from the media conduct list.`,
      confirmLabel: "Remove",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await authApi.deleteMediaConduct(row.id);
      toast.success("Removed");
      if (openId === row.id) setOpenId(null);
      await load();
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not remove this submission");
    }
  };

  return (
    <div className="space-y-5" data-testid="media-conduct-admin">
      {confirmDialog}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.25em] text-red-600 font-semibold">Utilities</p>
          <h1 className="text-2xl font-bold text-gray-900 mt-1">Media code of conduct</h1>
          <p className="text-sm text-gray-500 mt-1">Update the code volunteers read, then review signed acknowledgments and add leader signatures.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/media/code-of-conduct`); toast.success("Form link copied"); }}>
            <Copy className="h-4 w-4 mr-1" /> Copy form link
          </Button>
          <Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4 mr-1" /> Refresh</Button>
        </div>
      </div>

      <Tabs defaultValue="document">
        <TabsList>
          <TabsTrigger value="document">Code</TabsTrigger>
          <TabsTrigger value="submissions">Submissions</TabsTrigger>
        </TabsList>
        <TabsContent value="document" className="mt-4">
          <MediaConductDocumentEditor canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="submissions" className="mt-4 space-y-4">
      <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, branch, section, email, or phone" />

      <Card className="overflow-hidden border-0 shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-gray-500">
              <tr>
                <th className="px-4 py-3 font-medium">Volunteer</th>
                <th className="px-4 py-3 font-medium">Section</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Signed</th>
                <th className="px-4 py-3 font-medium">Leaders</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-500">Loading…</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-500">No signed acknowledgments yet. Share the form link with the media team.</td></tr>
              ) : filtered.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900">{row.full_name}</p>
                    <p className="text-xs text-gray-500">{[row.branch_name, row.residence].filter(Boolean).join(" · ")}</p>
                  </td>
                  <td className="px-4 py-3 text-gray-700">{row.section}</td>
                  <td className="px-4 py-3 text-gray-500">{[row.email, row.phone].filter(Boolean).join(" · ")}</td>
                  <td className="px-4 py-3 text-gray-600">{String(row.effective_date || "").slice(0, 10)}</td>
                  <td className="px-4 py-3">
                    <Badge className={signedCount(row) === 3 ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}>
                      {signedCount(row)}/3
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => open(row.id)}>Open</Button>
                    {canDelete && <Button size="sm" variant="outline" className="text-red-600" onClick={() => remove(row)}>Remove</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(openId)} onOpenChange={(open) => { if (!open) setOpenId(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{detail?.full_name || "Submission"}</DialogTitle></DialogHeader>
          {!detail ? <p className="text-sm text-gray-500">Loading…</p> : (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                <p><span className="text-gray-500">Of</span><br />{detail.residence}</p>
                <p><span className="text-gray-500">Church branch</span><br />{detail.branch_name || "—"}</p>
                <p><span className="text-gray-500">Section</span><br />{detail.section}</p>
                <p><span className="text-gray-500">Email</span><br />{detail.email}</p>
                <p><span className="text-gray-500">Phone</span><br />{detail.phone}</p>
                <p><span className="text-gray-500">Effective date</span><br />{String(detail.effective_date || "").slice(0, 10)}</p>
                <p><span className="text-gray-500">Submitted</span><br />{detail.created_at ? new Date(detail.created_at).toLocaleString() : "—"}</p>
              </div>
              <div>
                <p className="text-sm font-medium mb-2">Volunteer’s signature</p>
                {detail.volunteer_signature ? <img src={detail.volunteer_signature} alt={`${detail.full_name} signature`} className="w-full max-h-36 object-contain rounded-xl border bg-white" /> : <p className="text-sm text-gray-500">No signature stored.</p>}
              </div>
              {[
                ["leader_name", "leader_signature", "leader_typed", "Media team leader"],
                ["pastor1_name", "pastor1_signature", "pastor1_typed", "Pastor-in-charge 1"],
                ["pastor2_name", "pastor2_signature", "pastor2_typed", "Pastor-in-charge 2"],
              ].map(([nameKey, signKey, typedKey, label]) => (
                <div key={signKey} className="space-y-2 rounded-xl border p-3">
                  <div className="space-y-1.5">
                    <Label>{label}</Label>
                    <Input value={detail[nameKey] || ""} disabled={!canEdit} onChange={(event) => setDetail({ ...detail, [nameKey]: event.target.value })} placeholder="Name" />
                  </div>
                  <SignaturePad
                    label={`${label} signature`}
                    value={detail[signKey] || ""}
                    disabled={!canEdit}
                    onChange={(value) => setDetail((current) => ({ ...current, [signKey]: value }))}
                  />
                  <div className="space-y-1.5">
                    <Label htmlFor={typedKey}>Or type your name as your signature</Label>
                    <Input
                      id={typedKey}
                      value={detail[typedKey] || ""}
                      disabled={!canEdit}
                      placeholder="Type your full name"
                      onChange={(event) => setDetail((current) => ({ ...current, [typedKey]: event.target.value }))}
                    />
                    <p className="text-xs text-gray-500">Use this if you would rather not draw. A drawn signature is used when both are filled.</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenId(null)}>Close</Button>
            {canEdit && detail && (
              <Button className="bg-red-600 hover:bg-red-700" disabled={saving} onClick={saveSignatures}>Save leader signatures</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
