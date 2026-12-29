"use client";

import { AppWindow, Check, Copy, Link2, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// Link yang dibagikan diberi tanda utm supaya Analitik Katalog tahu klik berasal dari bagikan (pembeli) atau dari admin,
// bukan lagi tercampur di "langsung".
export function ShareUnitButton({
  model,
  spec,
  price,
  medium = "buyer"
}: {
  model: string;
  spec?: string;
  price?: string;
  medium?: "buyer" | "admin";
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [canShare, setCanShare] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnOutside(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    // Menu rata kiri dengan tombol; kalau keluar layar kanan, geser ke kiri secukupnya.
    const menu = menuRef.current;
    if (menu) {
      const overflow = menu.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
      if (overflow > 0) menu.style.left = `${-overflow}px`;
    }
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function buildLink() {
    return `${window.location.origin}${window.location.pathname}?utm_source=wa&utm_medium=${medium}&utm_campaign=bagikan-unit`;
  }

  function buildText() {
    return [`*${model}*`, spec, price ? `Harga ${price}` : "", "QC ketat, garansi toko. Stok FS Comp Pekalongan.", buildLink()].filter(Boolean).join("\n");
  }

  async function copy(value: string, done: string) {
    setOpen(false);
    try {
      await navigator.clipboard.writeText(value);
      setStatus(done);
    } catch {
      setStatus("Gagal menyalin");
    }
    window.setTimeout(() => setStatus(""), 1800);
  }

  async function shareToApp() {
    setOpen(false);
    try {
      await navigator.share({ title: `${model} - FS Comp`, text: buildText() });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      await copy(buildText(), "Teks Disalin");
    }
  }

  function toggle() {
    setCanShare(typeof navigator.share === "function");
    setOpen((value) => !value);
  }

  return (
    <div className="shareMenuWrap" ref={wrapRef}>
      <button className="secondaryButton" type="button" onClick={toggle} aria-expanded={open}>
        {status ? <Check size={17} /> : <Share2 size={17} />}
        {status || (medium === "admin" ? "Bagikan ke WA" : "Bagikan Produk")}
      </button>
      {open ? (
        <div className="shareMenu" ref={menuRef}>
          <button type="button" onClick={() => copy(buildText(), "Teks Disalin")}>
            <Copy size={16} /> Salin keterangan + link
          </button>
          <button type="button" onClick={() => copy(buildLink(), "Link Disalin")}>
            <Link2 size={16} /> Salin link saja
          </button>
          {canShare ? (
            <button type="button" onClick={shareToApp}>
              <AppWindow size={16} /> Kirim lewat aplikasi…
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
