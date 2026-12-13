import { useEffect, useRef } from "react";
import { Button } from "../ui/button";

function canvasPoint(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height,
  };
}

export function SignaturePad({ label, value = "", onChange, disabled = false }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const inked = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1f2937";
    if (!value) {
      inked.current = false;
      return undefined;
    }
    const image = new Image();
    image.onload = () => {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      inked.current = true;
    };
    image.src = value;
    return undefined;
  }, [value]);

  const publish = () => {
    const canvas = canvasRef.current;
    if (!canvas || !inked.current) {
      onChange("");
      return;
    }
    onChange(canvas.toDataURL("image/png"));
  };

  const start = (event) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const point = canvasPoint(canvas, event);
    drawing.current = true;
    inked.current = true;
    canvas.setPointerCapture(event.pointerId);
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
  };

  const move = (event) => {
    if (!drawing.current || disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const point = canvasPoint(canvas, event);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  };

  const end = (event) => {
    if (!drawing.current) return;
    drawing.current = false;
    if (canvasRef.current?.hasPointerCapture?.(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId);
    }
    publish();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-800">{label}</p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || !value}
          onClick={() => onChange("")}
        >
          Clear
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        width={640}
        height={180}
        aria-label={label}
        className={`w-full h-36 rounded-xl border bg-white touch-none ${disabled ? "opacity-60" : "cursor-crosshair"}`}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <p className="text-xs text-gray-500">Sign with a finger, stylus, or mouse.</p>
    </div>
  );
}
