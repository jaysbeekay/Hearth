"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Upload, FileText, X } from "lucide-react";
import { cn, humanFileSize } from "@/lib/utils";
import { MAX_UPLOAD_BYTES } from "@/lib/uploadLimits";
import { buttonClass, cardClass } from "@/lib/ui";

/** #792 — a touch screen can't drag a file in, so it gets a button's look and wording instead. */
export function UploadPrompt({
  label = "Drag a file here or click to browse",
  touchLabel = "Choose a photo or PDF",
}: {
  label?: string;
  touchLabel?: string;
}) {
  return (
    <>
      <span className="text-sm font-medium pointer-coarse:hidden">{label}</span>
      <span className="hidden pointer-coarse:block">
        <span className={buttonClass("secondary")}>{touchLabel}</span>
      </span>
    </>
  );
}

export function FileDropZone({
  name = "file",
  accept = ".pdf,.doc,.docx,image/*",
  required,
  onFileSelected,
  label,
  touchLabel,
  hint = "PDF, Word, or image — up to 15MB",
}: {
  name?: string;
  accept?: string;
  required?: boolean;
  onFileSelected?: (file: File | null) => void;
  label?: string;
  touchLabel?: string;
  hint?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  function applyFile(f: File) {
    if (f.size > MAX_UPLOAD_BYTES) {
      setError("File is too large (15MB max).");
      setFile(null);
      onFileSelected?.(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setError(null);
    setFile(f);
    onFileSelected?.(f);

    // Keep the actual <input type="file"> in sync via DataTransfer so a
    // drag-and-drop drop still submits under `name` like a normal file pick.
    const dt = new DataTransfer();
    dt.items.add(f);
    if (inputRef.current) inputRef.current.files = dt.files;
  }

  function clearFile() {
    setFile(null);
    setError(null);
    onFileSelected?.(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  // Native form.reset() clears the underlying <input> but not our own
  // React state (filename/error), so sync explicitly.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const onFormReset = () => {
      setFile(null);
      setError(null);
      onFileSelected?.(null);
    };
    form.addEventListener("reset", onFormReset);
    return () => form.removeEventListener("reset", onFormReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-2">
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) applyFile(f);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-6 text-center transition-colors",
          "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent has-[:focus-visible]:outline-offset-2",
          dragOver ? "border-accent bg-accent/5" : "border-border-control hover:border-accent/50",
        )}
      >
        <Upload size={20} className="text-muted" />
        <UploadPrompt label={label} touchLabel={touchLabel} />
        <p className="text-xs text-muted">{hint}</p>
        {/* #285 — capture-time disclosure that this isn't private storage. */}
        <p className="text-xs text-muted">Visible to your whole household once saved.</p>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          name={name}
          accept={accept}
          required={required && !file}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) applyFile(f);
          }}
        />
      </label>
      {file && (
        <div className={cardClass({ padding: "none" }, "flex items-center gap-2 px-3 py-2 text-sm")}>
          <FileText size={16} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="shrink-0 text-xs text-muted">{humanFileSize(file.size)}</span>
          <button
            type="button"
            onClick={clearFile}
            aria-label={`Remove ${file.name}`}
            className={buttonClass("quiet", { icon: true }, "text-muted hover:text-danger")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
