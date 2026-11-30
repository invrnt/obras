"use client";

import { useState } from "react";

import { Icon } from "@/components/public/app/icons";

type FileUploadControlProps = {
  playId: string;
  onInsert: (snippet: string) => void;
  /** Reports the upload outcome (shown as a toast by the editor). */
  onStatus?: (message: string, kind: "ok" | "error") => void;
  className?: string;
};

/** Compact toolbar button: uploads an image or audio file and inserts its Markdown/HTML snippet. */
export function FileUploadControl({ playId, onInsert, onStatus, className = "" }: FileUploadControlProps) {
  const [isUploading, setIsUploading] = useState(false);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];

    if (!file) {
      return;
    }

    setIsUploading(true);

    try {
      const query = new URLSearchParams({ fileName: file.name, playId });
      const response = await fetch(`/api/admin/upload?${query}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        url?: string;
      };

      if (!response.ok || !payload.url) {
        onStatus?.(payload.error || "No se pudo subir el archivo.", "error");
        return;
      }

      const snippet = file.type.startsWith("image/")
        ? `\n![${file.name}](${payload.url})\n`
        : `\n<audio controls src="${payload.url}"></audio>\n`;

      onInsert(snippet);
      onStatus?.(`Archivo subido: ${file.name}`, "ok");
    } catch {
      onStatus?.("No se pudo subir el archivo.", "error");
    } finally {
      input.value = "";
      setIsUploading(false);
    }
  }

  return (
    <label
      className={`a-ed-tool ${isUploading ? "is-busy" : ""} ${className}`.trim()}
      title="Sube una imagen o un audio e inserta el bloque en el cursor"
      aria-disabled={isUploading}
    >
      <input
        type="file"
        accept="image/*,audio/*"
        onChange={handleFileChange}
        disabled={isUploading}
        className="a-ed-visuallyHidden"
      />
      <Icon name={isUploading ? "refresh" : "music"} size={16} />
      <span className="a-ed-toolLabel">{isUploading ? "Subiendo…" : "Imagen/audio"}</span>
    </label>
  );
}
