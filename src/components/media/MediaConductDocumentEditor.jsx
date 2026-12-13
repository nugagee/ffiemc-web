import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { authApi, formatApiError } from "../../lib/api";
import { blankConductDocument, conductDocumentForEditor, isSavedConductDocument } from "../../data/mediaConduct";
import { useConfirmDialog } from "../admin/ConfirmDialog";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";

const pointsText = (points) => (points || []).join("\n");

export function MediaConductDocumentEditor({ canEdit }) {
  const { confirm, dialog } = useConfirmDialog();
  const [doc, setDoc] = useState(blankConductDocument);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [published, setPublished] = useState(false);
  const [loadError, setLoadError] = useState("");

  const apply = useCallback((payload) => {
    const content = payload?.content || payload;
    setPublished(isSavedConductDocument(content));
    setDoc(conductDocumentForEditor(content));
    setUpdatedAt(payload?.updated_at || null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      apply(await authApi.getMediaConductDocument());
    } catch (err) {
      setLoadError(formatApiError(err.message) || "Could not load the code of conduct");
      setDoc(blankConductDocument());
      setPublished(false);
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => { load(); }, [load]);

  const setField = (key) => (event) => setDoc((current) => ({ ...current, [key]: event.target.value }));

  const updateSection = (index, patch) => {
    setDoc((current) => ({
      ...current,
      sections: current.sections.map((section, itemIndex) => (itemIndex === index ? { ...section, ...patch } : section)),
    }));
  };

  const moveSection = (index, direction) => {
    setDoc((current) => {
      const next = index + direction;
      if (next < 0 || next >= current.sections.length) return current;
      const sections = [...current.sections];
      const [item] = sections.splice(index, 1);
      sections.splice(next, 0, item);
      return { ...current, sections };
    });
  };

  const removeSection = (index) => {
    setDoc((current) => ({
      ...current,
      sections: current.sections.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const restore = async () => {
    const ok = await confirm({
      title: "Restore the original wording?",
      description: "This puts the original code back into the editor. It is not published until you save.",
      confirmLabel: "Restore",
      variant: "warning",
    });
    if (ok) setDoc(blankConductDocument());
  };

  const save = async () => {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      const saved = await authApi.saveMediaConductDocument({
        ...doc,
        sections: doc.sections.map((section) => ({
          title: section.title.trim(),
          body: section.body.trim(),
          points: pointsText(section.points).split("\n").map((line) => line.trim()).filter(Boolean),
        })),
        volunteer_sections: doc.volunteer_sections,
      });
      apply(saved);
      toast.success("Code of conduct updated");
    } catch (err) {
      toast.error(formatApiError(err.message) || "Could not save the code of conduct");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="text-sm text-gray-500">Loading the code…</p>;

  return (
    <div className="space-y-4">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">
          {loadError
            ? loadError
            : published
              ? `Published on the public form${updatedAt ? ` · last saved ${new Date(updatedAt).toLocaleString()}` : ""}.`
              : "The public form is still using the original wording. Save to publish your edits."}
        </p>
        {canEdit && (
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={restore}>Restore original</Button>
            <Button type="button" className="bg-red-600 hover:bg-red-700" disabled={saving} onClick={save}>
              {saving ? "Saving…" : "Save code"}
            </Button>
          </div>
        )}
      </div>

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="conduct-doc-eyebrow">Label</Label>
              <Input id="conduct-doc-eyebrow" value={doc.eyebrow} disabled={!canEdit} onChange={setField("eyebrow")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="conduct-doc-title">Page title</Label>
              <Input id="conduct-doc-title" value={doc.title} disabled={!canEdit} onChange={setField("title")} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conduct-doc-intro">Introduction</Label>
            <Textarea id="conduct-doc-intro" value={doc.intro} disabled={!canEdit} onChange={setField("intro")} rows={3} />
          </div>
        </CardContent>
      </Card>

      {doc.sections.map((section, index) => (
        <Card key={index} className="border-0 shadow-sm">
          <CardContent className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-gray-900">Section {index + 1}</p>
              {canEdit && (
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="outline" disabled={index === 0} onClick={() => moveSection(index, -1)} aria-label="Move section up">
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={index === doc.sections.length - 1} onClick={() => moveSection(index, 1)} aria-label="Move section down">
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="sm" variant="outline" className="text-red-600" onClick={() => removeSection(index)} aria-label="Remove section">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`conduct-section-title-${index}`}>Title</Label>
              <Input id={`conduct-section-title-${index}`} value={section.title} disabled={!canEdit} onChange={(event) => updateSection(index, { title: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`conduct-section-body-${index}`}>Body</Label>
              <Textarea id={`conduct-section-body-${index}`} value={section.body} disabled={!canEdit} rows={4} onChange={(event) => updateSection(index, { body: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`conduct-section-points-${index}`}>Points, one per line</Label>
              <Textarea
                id={`conduct-section-points-${index}`}
                value={pointsText(section.points)}
                disabled={!canEdit}
                rows={4}
                onChange={(event) => updateSection(index, { points: event.target.value.split("\n") })}
              />
            </div>
          </CardContent>
        </Card>
      ))}

      {canEdit && (
        <Button
          type="button"
          variant="outline"
          onClick={() => setDoc((current) => ({ ...current, sections: [...current.sections, { title: "", body: "", points: [] }] }))}
        >
          <Plus className="h-4 w-4 mr-1" /> Add section
        </Button>
      )}

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="conduct-ack-title">Acknowledgment title</Label>
            <Input id="conduct-ack-title" value={doc.acknowledgment_title} disabled={!canEdit} onChange={setField("acknowledgment_title")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conduct-ack">Acknowledgment</Label>
            <Textarea id="conduct-ack" value={doc.acknowledgment} disabled={!canEdit} onChange={setField("acknowledgment")} rows={4} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conduct-volunteer-sections">Media sections in the form, one per line</Label>
            <Textarea
              id="conduct-volunteer-sections"
              value={doc.volunteer_sections.join("\n")}
              disabled={!canEdit}
              rows={6}
              onChange={(event) => setDoc((current) => ({ ...current, volunteer_sections: event.target.value.split("\n") }))}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
