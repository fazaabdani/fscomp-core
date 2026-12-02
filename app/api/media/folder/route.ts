import { NextResponse } from "next/server";
import { forbidden, hasStaffAccess } from "@/lib/api-auth";
import { findOrCreateFolder } from "@/lib/media-upload";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Buat folder foto baru langsung dari pemilih foto (tanpa pindah ke halaman Media). Nama yang sama di folder yang sama dipakai ulang. */
export async function POST(request: Request) {
  if (!(await hasStaffAccess(["admin", "teknisi"]))) return forbidden();

  const body = (await request.json().catch(() => null)) as { name?: unknown; parentId?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
  const parentId = typeof body?.parentId === "string" && body.parentId.trim() ? body.parentId.trim() : null;

  if (name.length < 1 || name.length > 120) {
    return NextResponse.json({ error: "invalid-name" }, { status: 400 });
  }

  if (parentId) {
    const parent = await prisma.mediaFolder.findUnique({ where: { id: parentId }, select: { id: true } });
    if (!parent) return NextResponse.json({ error: "parent-not-found" }, { status: 404 });
  }

  try {
    const folder = await findOrCreateFolder(name, parentId);
    return NextResponse.json({ folder: { id: folder.id, name: folder.name, parentId: folder.parentId } });
  } catch {
    return NextResponse.json({ error: "create-failed" }, { status: 500 });
  }
}
