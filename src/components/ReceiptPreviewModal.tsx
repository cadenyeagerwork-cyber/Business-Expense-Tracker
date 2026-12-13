"use client";

export function ReceiptPreviewModal({
  url,
  filename,
  onClose,
}: {
  url: string;
  filename: string;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--background)",
          borderRadius: 8,
          width: "min(900px, 92vw)",
          height: "min(85vh, 1100px)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "0.5rem 0.75rem",
            borderBottom: "1px solid rgba(128,128,128,0.3)",
          }}
        >
          <span style={{ fontSize: "0.9rem" }}>{filename}</span>
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <a href={url} target="_blank" rel="noreferrer" className="muted">
              Open in new tab
            </a>
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <iframe src={url} title={filename} style={{ flex: 1, border: "none", width: "100%" }} />
      </div>
    </div>
  );
}
