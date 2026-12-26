-- HSC Student AI Tutor: search across ALL uploaded books (no document filter).
-- Safe to run on a database that already ran the original 001_init.sql.

drop function if exists match_chunks(vector, uuid, integer);
drop function if exists match_chunks(vector, integer);

create or replace function match_chunks (
  query_embedding vector(768),
  match_count int default 5
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  filename text,
  similarity float
)
language sql stable
as $$
  select
    chunks.id,
    chunks.document_id,
    chunks.content,
    documents.filename,
    1 - (chunks.embedding <=> query_embedding) as similarity
  from chunks
  join documents on documents.id = chunks.document_id
  order by chunks.embedding <=> query_embedding
  limit match_count;
$$;
