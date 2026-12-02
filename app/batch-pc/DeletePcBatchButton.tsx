"use client";

import { Trash2 } from "lucide-react";

export function DeletePcBatchButton({ batchLabel, currentUsername }: { batchLabel: string; currentUsername: string }) {
  return (
    <>
      <input name="confirmUsername" type="hidden" />
      <button
        className="batchTrashButton"
        type="submit"
        aria-label={`Hapus batch ${batchLabel}`}
        title="Hapus batch kosong ini (perlu konfirmasi)"
        onClick={(event) => {
          const typed = window.prompt(`Hapus batch PC ${batchLabel}?\n\nBatch ini kosong, jadi tidak ada barang yang ikut terhapus.\n\nKetik username login Anda untuk konfirmasi: ${currentUsername}`);
          if (typed !== currentUsername) {
            event.preventDefault();
            if (typed !== null) window.alert("Konfirmasi dibatalkan: username tidak cocok.");
            return;
          }
          const input = event.currentTarget.form?.elements.namedItem("confirmUsername");
          if (input instanceof HTMLInputElement) input.value = typed;
        }}
      >
        <Trash2 size={18} />
      </button>
    </>
  );
}
