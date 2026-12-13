import { conductDocumentForEditor } from "../data/mediaConduct";
import { hasDrawnSignature } from "./typedSignature";

function readDocument(value) {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value;
}

export async function buildMediaConductPdf(submission) {
  const { jsPDF } = await import("jspdf");
  const conduct = conductDocumentForEditor(readDocument(submission?.document));
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let y = margin;

  const ensure = (height) => {
    if (y + height > pageHeight - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const write = (text, { size = 11, style = "normal", gap = 8 } = {}) => {
    const value = String(text || "").trim();
    if (!value) return;
    doc.setFont("times", style);
    doc.setFontSize(size);
    const lineHeight = size + 4;
    doc.splitTextToSize(value, maxWidth).forEach((line) => {
      ensure(lineHeight);
      doc.text(line, margin, y);
      y += lineHeight;
    });
    y += gap;
  };

  write("Fire-Fire International Evangelical Church", { size: 11, style: "italic", gap: 4 });
  write(conduct.title || "Code of Conduct", { size: 20, style: "bold", gap: 8 });
  write(conduct.intro, { gap: 14 });

  conduct.sections.forEach((section) => {
    write(section.title, { size: 13, style: "bold", gap: 4 });
    write(section.body, { gap: 4 });
    (section.points || []).forEach((point) => write(`•  ${point}`, { gap: 2 }));
    y += 8;
  });

  write(conduct.acknowledgment_title, { size: 13, style: "bold", gap: 4 });
  write(conduct.acknowledgment, { gap: 12 });
  write(
    `I, ${submission.full_name || ""}, of ${submission.residence || ""}, volunteering in the ${submission.section || ""} section.`,
    { gap: 4 }
  );
  write(`Church branch: ${submission.branch_name || "—"}`, { gap: 2 });
  write(`Email: ${submission.email || "—"}`, { gap: 2 });
  write(`Phone: ${submission.phone || "—"}`, { gap: 2 });
  write(`Effective date: ${String(submission.effective_date || "").slice(0, 10)}`, { gap: 14 });

  [
    ["Volunteer’s signature", submission.full_name, submission.volunteer_signature],
    ["Media team leader", submission.leader_name, submission.leader_signature],
    ["Pastor-in-charge 1", submission.pastor1_name, submission.pastor1_signature],
    ["Pastor-in-charge 2", submission.pastor2_name, submission.pastor2_signature],
  ].forEach(([role, name, image]) => {
    ensure(130);
    write(role, { size: 12, style: "bold", gap: 2 });
    write(name || "—", { gap: 4 });
    if (hasDrawnSignature(image)) {
      ensure(70);
      doc.addImage(image, "PNG", margin, y, 220, 62);
      y += 78;
    }
  });

  const uri = doc.output("datauristring");
  return uri.slice(uri.indexOf(",") + 1);
}
