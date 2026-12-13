export function hasDrawnSignature(value) {
  return String(value || "").startsWith("data:image/png");
}

export function typedNameToSignature(name) {
  const text = String(name || "").trim();
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 180;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#1f2937";
  ctx.textBaseline = "middle";
  let size = 64;
  ctx.font = `italic ${size}px "Segoe Script", "Bradley Hand", "Apple Chancery", cursive`;
  while (size > 28 && ctx.measureText(text).width > 560) {
    size -= 2;
    ctx.font = `italic ${size}px "Segoe Script", "Bradley Hand", "Apple Chancery", cursive`;
  }
  ctx.fillText(text, 36, 96);
  return canvas.toDataURL("image/png");
}

/** A drawn signature wins. A typed name is rendered when nothing was drawn. */
export function resolveSignature(drawn, typedName) {
  if (hasDrawnSignature(drawn)) return drawn;
  const typed = String(typedName || "").trim();
  if (typed.length >= 2) return typedNameToSignature(typed);
  return String(drawn || "");
}
