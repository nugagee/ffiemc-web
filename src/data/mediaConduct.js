export const DEFAULT_MEDIA_CONDUCT = {
  eyebrow: "Media team",
  title: "Code of Conduct",
  intro: "Fire-Fire International Evangelical Church. Read the code, then sign at the bottom.",
  acknowledgment_title: "13. Acknowledgment and compliance",
  acknowledgment: "By joining and serving in the Media Team of Fire-Fire International Evangelical Church, I affirm that I have read, understood, and agreed to abide by the provisions of this Code of Conduct. I acknowledge that failure to comply constitutes a breach of trust and may attract disciplinary measures as stipulated herein.",
};

export const MEDIA_SECTIONS = [
  "Camera",
  "Sound",
  "Graphics",
  "Photography",
  "Livestream",
  "Social media",
  "Editing",
  "Lighting",
  "Projection",
  "Other",
];

export const MEDIA_CONDUCT_SECTIONS = [
  {
    title: "1. Preamble",
    body: "The Media Team of Fire-Fire International Evangelical Church is an integral arm of the ministry, committed to advancing the Gospel of Christ through digital and visual communication. As ambassadors of the Church and representatives of the Kingdom, members of the Media Team are required to uphold the highest standards of discipline, integrity, and spiritual excellence. This Code of Conduct serves as a binding guide for all team members, both current and intending, ensuring order, accountability, and harmony in service to God and His Church.",
  },
  {
    title: "2. Purpose",
    body: "The purpose of this Code is to:",
    points: [
      "Promote discipline and excellence within the Media Team.",
      "Establish clear behavioural and ethical expectations.",
      "Safeguard the spiritual, moral, and professional image of the Church.",
      "Ensure unity, respect, and commitment among all members.",
    ],
  },
  {
    title: "3. Scope and application",
    body: "This Code applies to all individuals serving under the Media Department, whether as volunteers, interns, or technical assistants. Compliance with these provisions is mandatory at all times during and outside official assignments.",
  },
  {
    title: "4. Core values",
    points: [
      "Integrity: Upholding honesty and moral soundness in all dealings.",
      "Discipline: Demonstrating self-control, order, and prompt obedience to instructions.",
      "Excellence: Pursuing quality and improvement in every assigned task.",
      "Loyalty: Commitment to the vision and leadership of Fire-Fire International Evangelical Church.",
      "Spirituality: Maintaining a consistent and growing relationship with God through prayer, Word study, and holy living.",
    ],
  },
  {
    title: "5. General conduct",
    body: "Every member must conduct themselves in a manner that glorifies God and honours the Church. Disrespect, insubordination, gossip, or any act that brings disrepute to the ministry is strictly prohibited. Members must show respect to the Media Team leaders and the general leadership of the Church. Punctuality, cooperation, and readiness to serve are expected at all times.",
  },
  {
    title: "6. Spiritual and moral standards",
    body: "Members shall maintain a life of holiness, prayer, and obedience to the Word of God. Any form of immorality, substance abuse, or behaviour inconsistent with Christian values will not be tolerated. Members are encouraged to participate in Church programs and maintain fellowship with the Body of Christ.",
  },
  {
    title: "7. Attendance and punctuality",
    body: "Members must be punctual to meetings, services, and assignments. Absence without prior notice or valid reason shall be viewed as misconduct. Repeated lateness or absenteeism may attract disciplinary action.",
  },
  {
    title: "8. Confidentiality and integrity",
    body: "Information, recordings, or materials obtained in the course of duty must not be shared or disclosed without proper authorization. All media content remains the property of Fire-Fire International Evangelical Church. Members must avoid tampering with church equipment or data for personal gain.",
  },
  {
    title: "9. Use of equipment and church property",
    body: "All media equipment must be handled responsibly and strictly for official purposes. Any damage resulting from negligence will attract appropriate accountability measures. Members must seek permission before using or borrowing any Church property. Members are required to make use of only approved and authorized equipment in carrying out their duties within the Church. The use of personal or unapproved devices for official assignments is strictly prohibited.",
  },
  {
    title: "10. Dress code and appearance",
    body: "Members are expected to dress decently, modestly, and appropriately during Church services and events. Outfits that are revealing, distracting, or inconsistent with Christian values are not permitted.",
  },
  {
    title: "11. Communication and representation",
    body: "Members shall represent the Church and its leadership respectfully in speech, writing, and conduct. No member shall make public statements, posts, or comments on behalf of the Church without authorization from the leadership.",
  },
  {
    title: "12. Disciplinary measures",
    body: "Violation of any provision of this Code shall attract appropriate disciplinary actions, which may include:",
    points: [
      "Verbal or written warning: issued for first-time or minor offences.",
      "Removal or suspension: applied in cases of repeated misconduct, insubordination, or acts that bring dishonour to the Church.",
      "All disciplinary decisions shall be made under the authority of the Media Head in consultation with the Church Leadership.",
    ],
  },
];

function cleanLines(value) {
  return (Array.isArray(value) ? value : String(value || "").split("\n"))
    .map((line) => String(line || "").trim())
    .filter(Boolean);
}

export function blankConductDocument() {
  return {
    ...DEFAULT_MEDIA_CONDUCT,
    sections: MEDIA_CONDUCT_SECTIONS.map((section) => ({
      title: section.title,
      body: section.body || "",
      points: [...(section.points || [])],
    })),
    volunteer_sections: [...MEDIA_SECTIONS],
  };
}

export function isSavedConductDocument(raw) {
  return Boolean(raw && Array.isArray(raw.sections) && raw.sections.some((section) => String(section?.title || "").trim()));
}

/** Saved wording when present. The built-in code is used until an admin publishes a document. */
export function conductDocumentForEditor(raw) {
  if (!isSavedConductDocument(raw)) return blankConductDocument();
  const volunteers = cleanLines(raw.volunteer_sections);
  return {
    eyebrow: String(raw.eyebrow || DEFAULT_MEDIA_CONDUCT.eyebrow).trim() || DEFAULT_MEDIA_CONDUCT.eyebrow,
    title: String(raw.title || DEFAULT_MEDIA_CONDUCT.title).trim() || DEFAULT_MEDIA_CONDUCT.title,
    intro: String(raw.intro || DEFAULT_MEDIA_CONDUCT.intro).trim() || DEFAULT_MEDIA_CONDUCT.intro,
    acknowledgment_title: String(raw.acknowledgment_title || DEFAULT_MEDIA_CONDUCT.acknowledgment_title).trim() || DEFAULT_MEDIA_CONDUCT.acknowledgment_title,
    acknowledgment: String(raw.acknowledgment || DEFAULT_MEDIA_CONDUCT.acknowledgment).trim() || DEFAULT_MEDIA_CONDUCT.acknowledgment,
    sections: raw.sections
      .map((section) => ({
        title: String(section?.title || "").trim(),
        body: String(section?.body || "").trim(),
        points: cleanLines(section?.points),
      }))
      .filter((section) => section.title),
    volunteer_sections: volunteers.length ? volunteers : [...MEDIA_SECTIONS],
  };
}
