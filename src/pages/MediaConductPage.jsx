import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import { authApi, formatApiError } from "../lib/api";
import { sendMediaConductAdminEmail } from "../lib/email";
import { useSettings } from "../context/SettingsContext";
import { blankConductDocument, conductDocumentForEditor } from "../data/mediaConduct";
import { SignaturePad } from "../components/media/SignaturePad";
import { hasDrawnSignature, typedNameToSignature } from "../lib/typedSignature";
import { BranchSelect } from "../components/programs/BranchSelect";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALREADY_SUBMITTED = /already made a submission/i;

function fieldErrors(form) {
  const errors = {};
  if (form.full_name.trim().length < 2) errors.full_name = "Enter your full name";
  if (form.residence.trim().length < 2) errors.residence = "Enter where you live";
  if (!form.branch_id) errors.branch_id = "Choose your church branch";
  if (!form.section) errors.section = "Choose your media section";
  if (!EMAIL_RE.test(form.email.trim())) errors.email = "Enter a valid email address";
  if (form.phone.replace(/\D/g, "").length < 7) errors.phone = "Enter a phone number";
  if (!form.effective_date) errors.effective_date = "Enter the date you are signing";
  if (!form.agreed) errors.agreed = "Confirm that you have read and agree to this code";
  const typed = form.typed_name.trim().length >= 2;
  if (!hasDrawnSignature(form.signature) && !typed) {
    errors.signature = "Sign in the box, or type your name below it";
  }
  return errors;
}

const emptyForm = () => ({
  full_name: "",
  residence: "",
  branch_id: "",
  section: "",
  email: "",
  phone: "",
  effective_date: new Date().toISOString().slice(0, 10),
  signature: "",
  typed_name: "",
  agreed: false,
});

export default function MediaConductPage() {
  const { settings } = useSettings();
  const [conduct, setConduct] = useState(blankConductDocument);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [duplicate, setDuplicate] = useState("");
  useEffect(() => {
    authApi.getPublicMediaConductDocument()
      .then((content) => setConduct(conductDocumentForEditor(content)))
      .catch(() => setConduct(blankConductDocument()));
  }, []);

  const errors = useMemo(() => fieldErrors(form), [form]);
  const ready = Object.keys(errors).length === 0;
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (!ready || submitting) return;
    setSubmitting(true);
    setDuplicate("");
    try {
      const saved = await authApi.submitMediaConduct({
        full_name: form.full_name.trim(),
        residence: form.residence.trim(),
        branch_id: form.branch_id,
        section: form.section,
        email: form.email.trim(),
        phone: form.phone.trim(),
        effective_date: form.effective_date,
        volunteer_signature: hasDrawnSignature(form.signature)
          ? form.signature
          : typedNameToSignature(form.typed_name.trim()),
      });
      try {
        await sendMediaConductAdminEmail({
          fullName: saved.full_name || form.full_name.trim(),
          email: saved.email || form.email.trim(),
          phone: saved.phone || form.phone.trim(),
          residence: saved.residence || form.residence.trim(),
          branchName: saved.branch_name || "",
          section: saved.section || form.section,
          effectiveDate: String(saved.effective_date || form.effective_date || "").slice(0, 10),
          adminEmail: settings.notificationEmail,
          secondaryEmails: settings.secondaryNotificationEmails,
        });
      } catch (emailErr) {
        console.warn(emailErr);
      }
      setDone(saved);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      const message = formatApiError(err.message) || "Could not submit the form";
      if (ALREADY_SUBMITTED.test(message)) {
        setDuplicate("You already made a submission before.");
      }
      toast.error(ALREADY_SUBMITTED.test(message) ? "You already made a submission before." : message);
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="min-h-[70vh] bg-gradient-to-br from-red-50 via-white to-orange-50 py-16 px-4">
        <Card className="max-w-xl mx-auto border-0 shadow-md">
          <CardContent className="p-8 text-center space-y-4">
            <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto" />
            <h1 className="text-2xl font-bold text-gray-900">Acknowledgment received</h1>
            <p className="text-gray-600 leading-relaxed">
              Thank you, {done.full_name}. Your signature for the Media Team Code of Conduct is on record
              {done.effective_date ? ` from ${done.effective_date}` : ""}. The media leaders will add their signatures from the church office.
            </p>
            <Button asChild variant="outline"><Link to="/">Back to the church site</Link></Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-red-50 via-white to-orange-50" data-testid="media-conduct-page">
      <section className="py-12 md:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-8">
            <Badge className="bg-red-100 text-red-700 hover:bg-red-100 mb-3">{conduct.eyebrow || "Media team"}</Badge>
            <h1 className="text-3xl md:text-4xl font-bold text-gray-900">{conduct.title}</h1>
            <p className="text-gray-600 mt-3 leading-relaxed">
              {conduct.intro}
            </p>
          </div>

          <div className="space-y-4">
            {conduct.sections.map((section, index) => (
              <Card key={`${section.title}-${index}`} className="border-0 shadow-sm">
                <CardContent className="p-5 space-y-2">
                  <h2 className="font-semibold text-gray-900">{section.title}</h2>
                  {section.body ? <p className="text-sm text-gray-700 leading-relaxed">{section.body}</p> : null}
                  {section.points ? (
                    <ul className="list-disc pl-5 space-y-1 text-sm text-gray-700 leading-relaxed">
                      {section.points.map((point) => <li key={point}>{point}</li>)}
                    </ul>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="border-0 shadow-md mt-8">
            <CardContent className="p-5 md:p-6">
              <h2 className="text-lg font-semibold text-gray-900">{conduct.acknowledgment_title}</h2>
              <p className="text-sm text-gray-600 mt-2 leading-relaxed">{conduct.acknowledgment}</p>
              <form className="mt-5 space-y-4" onSubmit={submit}>
                {duplicate ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
                    {duplicate}
                  </p>
                ) : null}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-name">Full name *</Label>
                    <Input id="conduct-name" value={form.full_name} onChange={set("full_name")} aria-invalid={Boolean(errors.full_name)} />
                    {errors.full_name ? <p className="text-xs text-amber-800">{errors.full_name}</p> : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-residence">Of (address) *</Label>
                    <Input id="conduct-residence" value={form.residence} onChange={set("residence")} aria-invalid={Boolean(errors.residence)} />
                    {errors.residence ? <p className="text-xs text-amber-800">{errors.residence}</p> : null}
                  </div>
                  <div className="sm:col-span-2">
                    <BranchSelect
                      id="conduct-branch"
                      value={form.branch_id}
                      onChange={(branch_id) => setForm((current) => ({ ...current, branch_id }))}
                      error={errors.branch_id}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-section">Media section *</Label>
                    <select id="conduct-section" className="w-full h-10 rounded-md border bg-white px-3 text-sm" value={form.section} onChange={set("section")}>
                      <option value="">Select a section…</option>
                      {conduct.volunteer_sections.map((section) => <option key={section} value={section}>{section}</option>)}
                    </select>
                    {errors.section ? <p className="text-xs text-amber-800">{errors.section}</p> : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-date">Effective date *</Label>
                    <Input id="conduct-date" type="date" value={form.effective_date} onChange={set("effective_date")} aria-invalid={Boolean(errors.effective_date)} />
                    {errors.effective_date ? <p className="text-xs text-amber-800">{errors.effective_date}</p> : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-email">Email *</Label>
                    <Input id="conduct-email" type="email" value={form.email} onChange={set("email")} aria-invalid={Boolean(errors.email)} />
                    {errors.email ? <p className="text-xs text-amber-800">{errors.email}</p> : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="conduct-phone">Phone *</Label>
                    <Input id="conduct-phone" type="tel" value={form.phone} onChange={set("phone")} placeholder="080…" aria-invalid={Boolean(errors.phone)} />
                    {errors.phone ? <p className="text-xs text-amber-800">{errors.phone}</p> : null}
                  </div>
                </div>
                <SignaturePad label="Volunteer’s signature *" value={form.signature} onChange={(signature) => setForm((current) => ({ ...current, signature }))} />
                <div className="space-y-1.5">
                  <Label htmlFor="conduct-typed-signature">Or type your name as your signature</Label>
                  <Input
                    id="conduct-typed-signature"
                    value={form.typed_name}
                    onChange={set("typed_name")}
                    placeholder="Type your full name"
                    aria-invalid={Boolean(errors.signature)}
                  />
                  <p className="text-xs text-gray-500">Use this if you would rather not draw. A drawn signature is used when both are filled.</p>
                </div>
                {errors.signature ? <p className="text-xs text-amber-800">{errors.signature}</p> : null}
                <label className="flex items-start gap-3 text-sm text-gray-700">
                  <input type="checkbox" className="mt-1" checked={form.agreed} onChange={(event) => setForm((current) => ({ ...current, agreed: event.target.checked }))} />
                  <span>I have read this Code of Conduct and I agree to abide by it.</span>
                </label>
                {errors.agreed ? <p className="text-xs text-amber-800">{errors.agreed}</p> : null}
                <Button type="submit" disabled={!ready || submitting} className="w-full h-11 bg-red-600 hover:bg-red-700 disabled:bg-gray-300 disabled:text-gray-500">
                  {submitting ? "Submitting…" : "Submit signed acknowledgment"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
