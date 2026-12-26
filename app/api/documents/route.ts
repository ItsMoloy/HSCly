import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { isAdminAuthenticated } from "@/lib/adminAuth";

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseServerClient();

  const { data: documents, error } = await supabase
    .from("documents")
    .select("id, filename, uploaded_at")
    .order("uploaded_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = [];

  for (const doc of documents ?? []) {
    const { count, error: chunkError } = await supabase
      .from("chunks")
      .select("*", { count: "exact", head: true })
      .eq("document_id", doc.id);

    if (chunkError) {
      return NextResponse.json({ error: chunkError.message }, { status: 500 });
    }

    rows.push({
      id: doc.id,
      filename: doc.filename,
      uploaded_at: doc.uploaded_at,
      chunk_count: count ?? 0,
    });
  }

  return NextResponse.json({ documents: rows });
}
