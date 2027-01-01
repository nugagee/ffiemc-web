import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { X } from "lucide-react";
import { useActiveAnnouncements } from "../hooks/useActiveAnnouncements";
import { usePopupPriority } from "../context/PopupPriorityContext";
import { trackBannerEvent } from "../lib/bannerTrack";
import { pickAnnouncementImage } from "../lib/announcementImage";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

const hideKey = (id) => `ffiemc_announcement_hide_${id}`;
const DEFAULT_POPUP_DELAY_SEC = 3;

function popupDelayMs(item) {
  const sec = Number(item?.delay_seconds);
  return Math.max(0, (Number.isFinite(sec) ? sec : DEFAULT_POPUP_DELAY_SEC) * 1000);
}

function isHiddenForever(item) {
  try {
    return Boolean(localStorage.getItem(hideKey(item.id)));
  } catch {
    return false;
  }
}

function hideForever(item) {
  try {
    localStorage.setItem(hideKey(item.id), new Date().toISOString());
  } catch {
    /* ignore */
  }
}

function isShowOnce(item) {
  const mode = String(item?.popup_mode || "")
    .trim()
    .toLowerCase();
  if (mode) return mode === "once";
  return Boolean(item?.show_once);
}

function orientationOf(width, height) {
  if (!width || !height) return "unknown";
  const ratio = width / height;
  if (ratio < 0.9) return "portrait";
  if (ratio > 1.2) return "landscape";
  return "square";
}

export function AnnouncementPopup() {
  const location = useLocation();
  const { monthWelcomeBlocking } = usePopupPriority();
  const list = useActiveAnnouncements("popup");
  const eligible = list.filter((row) => row && !isHiddenForever(row));
  const [ready, setReady] = useState(false);
  const [closedVisit, setClosedVisit] = useState({});
  const [orientation, setOrientation] = useState("unknown");
  const [dialogOpen, setDialogOpen] = useState(false);
  /** null = first popup this visit (short open); number = ms to wait before the next after Close. */
  const [betweenPopupsMs, setBetweenPopupsMs] = useState(null);

  const item = eligible.find((row) => !closedVisit[row.id]) || null;
  const displayImage = useMemo(() => (item ? pickAnnouncementImage(item) : ""), [item]);

  // Fresh homepage visit: reset visit dismissals and wait for delay before first popup.
  useEffect(() => {
    setClosedVisit({});
    setReady(false);
    setDialogOpen(false);
    setBetweenPopupsMs(null);
    if (monthWelcomeBlocking) return undefined;
    const delayMs = popupDelayMs(eligible[0]);
    const t = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, eligible.map((r) => r.id).join(","), monthWelcomeBlocking]);

  // Open current item once ready; after Close / Don't show again, wait ~3s (or that banner's delay) before the next.
  useEffect(() => {
    if (monthWelcomeBlocking || !ready || !item) {
      setDialogOpen(false);
      return undefined;
    }
    const gapMs = betweenPopupsMs == null ? 80 : betweenPopupsMs;
    const t = window.setTimeout(() => setDialogOpen(true), gapMs);
    return () => window.clearTimeout(t);
  }, [ready, item?.id, betweenPopupsMs, monthWelcomeBlocking]);

  useEffect(() => {
    setOrientation("unknown");
  }, [item?.id, displayImage]);

  useEffect(() => {
    if (dialogOpen && item) trackBannerEvent(item.id, "view");
  }, [dialogOpen, item?.id]);

  const dismissForVisit = () => {
    if (!item) return;
    setDialogOpen(false);
    // Next popup in this visit waits the configured delay (default 3s).
    setBetweenPopupsMs(popupDelayMs(item) || DEFAULT_POPUP_DELAY_SEC * 1000);
    setClosedVisit((m) => ({ ...m, [item.id]: true }));
  };

  const onClose = () => {
    if (item) {
      trackBannerEvent(item.id, "close");
      // Once-per-visitor popups stay hidden after Close, Escape, or backdrop.
      if (isShowOnce(item)) hideForever(item);
    }
    // Every-visit popups hide for this visit only — refresh shows them again.
    dismissForVisit();
  };

  const onHideForever = () => {
    if (!item) return;
    hideForever(item);
    trackBannerEvent(item.id, "hide_forever");
    dismissForVisit();
  };

  const onClickCta = () => {
    if (item) {
      trackBannerEvent(item.id, "click");
      if (isShowOnce(item)) hideForever(item);
    }
    dismissForVisit();
  };

  const onReact = (kind) => {
    if (!item) return;
    trackBannerEvent(item.id, kind === "like" ? "react_like" : "react_interested");
  };

  if (!item && !dialogOpen) return null;
  if (!item) return null;

  const link = (item.link_url || "").trim();
  const isInternal = link.startsWith("/");
  const showRoute = item.route_enabled !== false && Boolean(link);
  const dialogWidth =
    orientation === "landscape"
      ? "max-w-3xl"
      : orientation === "portrait"
        ? "max-w-md sm:max-w-lg"
        : displayImage
          ? "max-w-xl"
          : "max-w-lg";

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className={`p-0 overflow-hidden gap-0 rounded-2xl [&>button:last-child]:hidden max-h-[min(78dvh,100%)] sm:max-h-[min(88dvh,100%)] flex flex-col ${dialogWidth}`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close announcement"
          className="absolute right-3 top-3 z-30 rounded-full border border-red-100 bg-white/80 p-2 text-navy/60 shadow-md transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        {displayImage ? (
          <div className="w-full bg-neutral-950 shrink-0 flex items-center justify-center">
            <img
              src={displayImage}
              alt=""
              onLoad={(e) => {
                const img = e.currentTarget;
                setOrientation(orientationOf(img.naturalWidth, img.naturalHeight));
              }}
              className={`block mx-auto w-auto h-auto max-w-full object-contain ${
                orientation === "landscape"
                  ? "max-h-[min(38dvh,22rem)] sm:max-h-[min(52vh,28rem)]"
                  : orientation === "portrait"
                    ? "max-h-[min(42dvh,26rem)] sm:max-h-[min(68vh,42rem)]"
                    : "max-h-[min(40dvh,24rem)] sm:max-h-[min(60vh,34rem)]"
              }`}
            />
          </div>
        ) : null}

        <div className="p-6 space-y-4 overflow-y-auto min-h-0">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold text-gray-900 pr-8">
              {item.title}
            </DialogTitle>
          </DialogHeader>
          {item.body ? (
            <p className="text-gray-600 whitespace-pre-wrap leading-relaxed">{item.body}</p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onReact("interested")}>
              I'm interested
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onReact("like")}>
              Like
            </Button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {showRoute ? (
              isInternal ? (
                <Button asChild className="bg-red-600 hover:bg-red-700">
                  <Link to={link} onClick={onClickCta}>
                    {item.link_text || "Learn more"}
                  </Link>
                </Button>
              ) : (
                <Button asChild className="bg-red-600 hover:bg-red-700">
                  <a href={link} target="_blank" rel="noreferrer" onClick={onClickCta}>
                    {item.link_text || "Learn more"}
                  </a>
                </Button>
              )
            ) : null}
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button variant="ghost" className="text-gray-500" onClick={onHideForever}>
              Don't show again
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default AnnouncementPopup;
