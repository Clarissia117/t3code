import { T, useGT } from "gt-react";
import { ImageIcon, UploadIcon, XIcon } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

import { normalizeProviderCustomIcon } from "../../providerCustomIcon";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const MAX_UPLOAD_BYTES = 5_000_000;
const ICON_MAX_DIMENSION = 96;
const ACCEPTED_ICON_TYPES = "image/png,image/jpeg,image/webp,image/gif";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Unsupported image data"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode image"));
    image.src = source;
  });
}

async function resizeIconFileToDataUrl(file: File): Promise<string> {
  const source = await readFileAsDataUrl(file);
  const image = await loadImage(source);
  const width = Math.max(1, image.naturalWidth);
  const height = Math.max(1, image.naturalHeight);
  const scale = Math.min(1, ICON_MAX_DIMENSION / width, ICON_MAX_DIMENSION / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("Canvas is unavailable");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

function ProviderCustomIconPanel(props: {
  readonly displayName: string;
  readonly shownValue: string;
  readonly onCommit: (value: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const remoteValue = props.shownValue.startsWith("data:") ? "" : props.shownValue;
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlValue = urlDraft ?? remoteValue;

  const commit = (value: string) => {
    setError(null);
    props.onCommit(value);
  };

  const applyUrl = () => {
    const normalized = normalizeProviderCustomIcon(urlValue);
    if (!normalized) {
      setError(gt`Enter an http(s) image URL.`);
      return;
    }
    commit(normalized);
    setUrlDraft(null);
    props.onClose();
  };

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!/^image\/(?:png|jpeg|webp|gif)$/i.test(file.type)) {
      setError(gt`Choose a PNG, JPEG, WebP, or GIF image.`);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError(gt`Choose an image smaller than 5 MB.`);
      return;
    }
    setError(null);
    try {
      const resized = await resizeIconFileToDataUrl(file);
      const normalized = normalizeProviderCustomIcon(resized);
      if (!normalized) {
        setError(gt`That image could not be used.`);
        return;
      }
      commit(normalized);
      props.onClose();
    } catch {
      setError(gt`That image could not be used.`);
    }
  };

  return (
    <div className="w-64 bg-popover">
      <div className="grid gap-3 p-3">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/40"
          >
            {props.shownValue ? (
              <img
                src={props.shownValue}
                alt=""
                draggable={false}
                className="size-full object-contain p-1"
              />
            ) : (
              <ImageIcon className="size-4 text-muted-foreground" />
            )}
          </span>
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
            <T>PNG, JPEG, WebP, or GIF. Larger images are resized to 96 px.</T>
          </p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_ICON_TYPES}
          className="hidden"
          onChange={(event) => void onFileChange(event)}
        />
        <Button
          type="button"
          size="compact"
          variant="outline"
          className="w-full"
          onClick={() => fileInputRef.current?.click()}
        >
          <UploadIcon aria-hidden />
          <T>Upload image</T>
        </Button>
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-foreground">
            <T>Image URL</T>
          </span>
          <div className="flex items-center gap-1.5">
            <Input
              nativeInput
              size="compact"
              className="min-w-0 flex-1"
              value={urlValue}
              placeholder={gt`Image URL`}
              aria-label={gt`Image URL for ${{ provider: props.displayName }}`}
              spellCheck={false}
              onChange={(event) => {
                setUrlDraft(event.currentTarget.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                applyUrl();
              }}
            />
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={urlValue.trim().length === 0}
              onClick={applyUrl}
            >
              <T>Apply</T>
            </Button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {props.shownValue ? (
          <div className="border-t border-border/60 pt-1">
            <Button
              type="button"
              size="compact"
              variant="ghost-muted"
              className="w-full justify-start"
              onClick={() => {
                setUrlDraft(null);
                commit("");
                props.onClose();
              }}
            >
              <XIcon className="size-3.5" aria-hidden />
              <T>Clear icon</T>
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ProviderCustomIconPicker(props: {
  readonly displayName: string;
  readonly value: string | undefined;
  readonly onCommit: (value: string) => void;
  readonly description?: string;
  readonly layout?: "stacked" | "inline";
}) {
  const gt = useGT();
  const { description, displayName, layout = "stacked", onCommit } = props;
  const value = normalizeProviderCustomIcon(props.value) ?? "";
  const [draft, setDraft] = useState<{ readonly icon: string; readonly base: string } | null>(null);
  const [open, setOpen] = useState(false);
  if (draft !== null && draft.base !== value) setDraft(null);
  const shownValue = draft !== null && draft.base === value ? draft.icon : value;
  const commit = (icon: string) => {
    const normalized = normalizeProviderCustomIcon(icon) ?? "";
    setDraft({ icon: normalized, base: value });
    onCommit(normalized);
  };

  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            aria-label={
              shownValue
                ? gt`Change icon for ${{ provider: displayName }}`
                : gt`Add icon for ${{ provider: displayName }}`
            }
          >
            {shownValue ? (
              <img
                src={shownValue}
                alt=""
                aria-hidden
                draggable={false}
                className="size-4 rounded-sm object-contain"
              />
            ) : (
              <ImageIcon aria-hidden />
            )}
          </Button>
        }
      />
      <PopoverPopup side="bottom" align="start" sideOffset={6} padding="none">
        <ProviderCustomIconPanel
          displayName={displayName}
          shownValue={shownValue}
          onCommit={commit}
          onClose={() => setOpen(false)}
        />
      </PopoverPopup>
    </Popover>
  );

  if (layout === "inline") return picker;

  return (
    <div className="grid gap-2">
      <span className="text-xs font-medium text-foreground">
        <T>Icon</T>
      </span>
      {picker}
      {description ? <span className="text-xs text-muted-foreground">{description}</span> : null}
    </div>
  );
}
