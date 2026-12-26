-- Enable the pgvector extension
create extension if not exists vector;

-- Drop old tables/function if they exist (from the OpenAI/1536-dim version)
drop function if exists match_chunks(vector, uuid, integer);
drop function if exists match_chunks(vector, integer);
drop table if exists chunks;
drop table if exists documents;

create table documents (
  id uuid primary key default gen_random_uuid(),
  filename text not null,
  uploaded_at timestamptz not null default now()
);

create table chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references documents(id) on delete cascade,
  content text not null,
  chunk_index int not null,
  embedding vector(768) -- matches Gemini text-embedding-004 dimensions
);

alter table documents enable row level security;
alter table chunks enable row level security;

create policy "Allow all on documents (dev)" on documents
  for all using (true) with check (true);

create policy "Allow all on chunks (dev)" on chunks
  for all using (true) with check (true);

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
