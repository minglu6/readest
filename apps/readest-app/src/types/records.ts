export interface DBBook {
  user_id: string;
  book_hash: string;
  meta_hash?: string;
  format: string;
  title: string;
  source_title?: string;
  author: string;
  group_id?: string;
  group_name?: string;
  tags?: string[];
  progress?: [number, number];
  reading_status?: string;
  // WeRead-style "added to shelf" marker (see Book.addedToShelfAt). ISO-8601
  // timestamp string of when the user added the book to their personal shelf,
  // or null/absent when the book is only in the library. Carried by the books
  // sync channel so shelf membership follows the user across devices.
  added_to_shelf_at?: string | null;
  // iSungrow hybrid model: true for books the user imported themselves (see
  // Book.isUserImported). Round-tripped by the books sync POST/GET so the
  // private mark follows the user across devices. Defaults to false on the
  // server (admin-pushed books never set it).
  is_user_imported?: boolean | null;

  metadata?: string | null;
  // B4a: cover image served by the platform (admin-synced books). Format is a
  // user-app-relative path like `/api/storage/cover?hash=<hash>` written by the
  // A3 sync worker. Null for locally-imported books that never synced a cover.
  cover_url?: string | null;
  // B4a: collection memberships fanned out from the admin side (Epic B). Each
  // entry is `{ name, is_featured }`; consumed by B4b for shelf grouping and
  // the "recommended" home rail. Null/absent when the book is in no collection.
  collections?: DBBookCollection[] | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
  uploaded_at?: string | null;
}

export interface DBBookCollection {
  name: string;
  is_featured?: boolean | null;
}

export interface DBBookConfig {
  user_id: string;
  book_hash: string;
  meta_hash?: string;
  location?: string;
  xpointer?: string;
  progress?: string;
  rsvp_position?: string;
  search_config?: string;
  view_settings?: string;

  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface DBBookNote {
  user_id: string;
  book_hash: string;
  meta_hash?: string;
  id: string;
  type: string;
  cfi?: string;
  xpointer0?: string;
  xpointer1?: string;
  page?: number;
  text?: string;
  style?: string;
  color?: string;
  note: string;

  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}
