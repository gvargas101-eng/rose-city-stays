import { useId, useRef, useState } from "react";
import { Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  copyPropertyLink,
  getPropertyShareUrl,
  sharePropertyListing,
} from "@/lib/propertySharing";
import { trackGoogleAnalyticsEvent } from "@/lib/googleAnalytics";

interface ShareListingButtonProps {
  slug: string;
  name: string;
  className?: string;
}

export default function ShareListingButton({
  slug,
  name,
  className,
}: ShareListingButtonProps) {
  const [sharing, setSharing] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const inFlight = useRef(false);
  const linkId = useId();
  const url = getPropertyShareUrl(slug);

  async function handleShare() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSharing(true);
    setCopyFailed(false);
    try {
      // Keep native sharing directly in this click's user-activation chain.
      const outcome = await sharePropertyListing({ slug, name });
      if (outcome === "copied" || outcome === "shared") {
        trackGoogleAnalyticsEvent("share", { method: outcome === "copied" ? "clipboard" : "native", content_type: "property", item_id: slug });
      }
      if (outcome === "copied") {
        toast.success("Property link copied", {
          description:
            "Paste it into a text, email, or message to share this home.",
        });
      } else if (outcome === "manual") {
        setManualOpen(true);
      }
    } catch {
      setManualOpen(true);
    } finally {
      inFlight.current = false;
      setSharing(false);
    }
  }

  async function handleCopy() {
    if (copying) return;
    setCopying(true);
    const copied = await copyPropertyLink(url);
    setCopying(false);
    setCopyFailed(!copied);
    if (copied) {
      trackGoogleAnalyticsEvent("share", { method: "clipboard", content_type: "property", item_id: slug });
      toast.success("Property link copied");
      setManualOpen(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className={className}
        aria-label={`Share this listing: ${name}`}
        disabled={sharing}
        onClick={handleShare}
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        {sharing ? "Opening share options…" : "Share this listing"}
      </Button>
      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Share this listing</DialogTitle>
            <DialogDescription>
              Share {name} using its direct booking link. This is a public
              listing, not a reservation or payment link.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 min-w-0">
            <label htmlFor={linkId} className="text-sm font-medium">
              Property link
            </label>
            <Input
              id={linkId}
              value={url}
              readOnly
              onFocus={event => event.currentTarget.select()}
              onClick={event => event.currentTarget.select()}
              className="w-full min-w-0"
            />
            <Button
              type="button"
              onClick={handleCopy}
              disabled={copying}
              className="w-full sm:w-auto"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              {copying ? "Copying…" : "Copy link"}
            </Button>
            <p
              className="text-sm text-muted-foreground"
              role={copyFailed ? "status" : undefined}
            >
              {copyFailed
                ? "Automatic copying is blocked. Select the link above, then use your device’s Copy option."
                : "You can also select the link above and copy it manually."}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
