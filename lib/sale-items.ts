// Aturan murni untuk baris item nota, dipakai saat membuat dan mengedit transaksi.

export type ComparableItem = {
  name: string;
  category: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  inventoryItemId: string | null;
  serialNumber: string | null;
  warrantyNote: string | null;
};

export function hasBundledBagAndMouse(items: { name: string; qty: number }[]) {
  const normalizedItems = items.map((item) => ({ name: item.name.toLowerCase(), qty: item.qty }));
  const hasBag = normalizedItems.some((item) => item.qty > 0 && item.name.includes("tas"));
  const hasMouse = normalizedItems.some((item) => item.qty > 0 && item.name.includes("mouse"));
  return hasBag && hasMouse;
}

/** Total jual, modal item, dan biaya penanganan bonus tas + mouse. */
export function itemTotals(items: { name: string; qty: number; unitPrice: number; unitCost: number }[]) {
  return {
    subtotal: items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0),
    cost: items.reduce((sum, item) => sum + item.qty * item.unitCost, 0) + (hasBundledBagAndMouse(items) ? 50000 : 0)
  };
}

const clean = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim();

const signature = (item: ComparableItem) =>
  JSON.stringify([clean(item.name), item.category, item.qty, item.unitPrice, item.unitCost, item.inventoryItemId ?? "", clean(item.serialNumber), clean(item.warrantyNote)]);

/** Urutan baris diabaikan: item nota lama bisa punya waktu buat yang sama sehingga urutannya tidak tetap. */
export function sameItems(before: ComparableItem[], after: ComparableItem[]) {
  if (before.length !== after.length) return false;
  const left = before.map(signature).sort();
  const right = after.map(signature).sort();
  return left.every((value, index) => value === right[index]);
}
