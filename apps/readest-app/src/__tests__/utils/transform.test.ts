import { describe, it, expect } from 'vitest';
import {
  transformBookNoteToDB,
  transformBookNoteFromDB,
  transformBookConfigToDB,
  transformBookConfigFromDB,
  transformBookToDB,
  transformBookFromDB,
} from '@/utils/transform';
import { Book, BookConfig, BookNote } from '@/types/book';
import { DBBook, DBBookConfig, DBBookNote } from '@/types/records';

describe('transformBookNoteToDB with xpointer fields', () => {
  it('passes through xpointer0 and xpointer1', () => {
    const note: BookNote = {
      bookHash: 'abc123',
      metaHash: 'meta456',
      id: 'note1',
      type: 'annotation',
      cfi: 'epubcfi(/6/4!/4/2/1:0)',
      xpointer0: '/body/DocFragment[2]/body/div[1]/p[1]/text().0',
      xpointer1: '/body/DocFragment[2]/body/div[1]/p[1]/text().50',
      text: 'highlighted text',
      note: 'my note',
      style: 'highlight',
      color: 'yellow',
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    };

    const dbNote = transformBookNoteToDB(note, 'user1');

    expect(dbNote.xpointer0).toBe('/body/DocFragment[2]/body/div[1]/p[1]/text().0');
    expect(dbNote.xpointer1).toBe('/body/DocFragment[2]/body/div[1]/p[1]/text().50');
    expect(dbNote.cfi).toBe('epubcfi(/6/4!/4/2/1:0)');
  });

  it('handles missing xpointer fields (Readest-only note)', () => {
    const note: BookNote = {
      bookHash: 'abc123',
      id: 'note2',
      type: 'annotation',
      cfi: 'epubcfi(/6/4!/4/2/1:0)',
      text: 'text',
      note: '',
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    };

    const dbNote = transformBookNoteToDB(note, 'user1');

    expect(dbNote.xpointer0).toBeUndefined();
    expect(dbNote.xpointer1).toBeUndefined();
    expect(dbNote.cfi).toBe('epubcfi(/6/4!/4/2/1:0)');
  });
});

describe('transformBookNoteFromDB with xpointer fields', () => {
  it('reads xpointer0 and xpointer1 from DB', () => {
    const dbNote: DBBookNote = {
      user_id: 'user1',
      book_hash: 'abc123',
      meta_hash: 'meta456',
      id: 'note1',
      type: 'annotation',
      cfi: 'epubcfi(/6/4!/4/2/1:0)',
      xpointer0: '/body/DocFragment[2]/body/div[1]/p[1]/text().0',
      xpointer1: '/body/DocFragment[2]/body/div[1]/p[1]/text().50',
      text: 'highlighted text',
      note: 'my note',
      style: 'highlight',
      color: 'yellow',
      created_at: '2023-11-14T22:13:20.000Z',
      updated_at: '2023-11-14T22:13:21.000Z',
    };

    const note = transformBookNoteFromDB(dbNote);

    expect(note.xpointer0).toBe('/body/DocFragment[2]/body/div[1]/p[1]/text().0');
    expect(note.xpointer1).toBe('/body/DocFragment[2]/body/div[1]/p[1]/text().50');
    expect(note.cfi).toBe('epubcfi(/6/4!/4/2/1:0)');
  });

  it('handles missing xpointer fields from DB', () => {
    const dbNote: DBBookNote = {
      user_id: 'user1',
      book_hash: 'abc123',
      id: 'note2',
      type: 'annotation',
      cfi: 'epubcfi(/6/4!/4/2/1:0)',
      note: '',
      created_at: '2023-11-14T22:13:20.000Z',
      updated_at: '2023-11-14T22:13:21.000Z',
    };

    const note = transformBookNoteFromDB(dbNote);

    expect(note.xpointer0).toBeUndefined();
    expect(note.xpointer1).toBeUndefined();
  });

  it('defaults cfi to empty string when missing from DB (KOReader note)', () => {
    const dbNote: DBBookNote = {
      user_id: 'user1',
      book_hash: 'abc123',
      id: 'note3',
      type: 'annotation',
      xpointer0: '/body/DocFragment[1]/body/p[1]/text().0',
      xpointer1: '/body/DocFragment[1]/body/p[1]/text().20',
      note: '',
      created_at: '2023-11-14T22:13:20.000Z',
      updated_at: '2023-11-14T22:13:21.000Z',
    };

    const note = transformBookNoteFromDB(dbNote);

    expect(note.cfi).toBe('');
    expect(note.xpointer0).toBe('/body/DocFragment[1]/body/p[1]/text().0');
    expect(note.xpointer1).toBe('/body/DocFragment[1]/body/p[1]/text().20');
  });
});

describe('transformBookFromDB cover_url / collections (B4a)', () => {
  const baseDBBook: DBBook = {
    user_id: 'user1',
    book_hash: 'hash1',
    format: 'PDF',
    title: 'Sample Alice',
    author: 'Lewis Carroll',
    created_at: '2023-11-14T22:13:20.000Z',
    updated_at: '2023-11-14T22:13:21.000Z',
  };

  it('maps cover_url to the stable coverUrl field (not the transient coverImageUrl)', () => {
    const dbBook: DBBook = {
      ...baseDBBook,
      cover_url: '/api/storage/cover?hash=f6dd04bc',
    };
    const book = transformBookFromDB(dbBook);
    // Must land on coverUrl so it survives the saveLibraryBooks strip + reload.
    expect(book.coverUrl).toBe('/api/storage/cover?hash=f6dd04bc');
    expect(book.coverImageUrl).toBeUndefined();
  });

  it('leaves coverUrl unset when cover_url is null (local book wins)', () => {
    const dbBook: DBBook = { ...baseDBBook, cover_url: null };
    const book = transformBookFromDB(dbBook);
    expect(book.coverUrl).toBeUndefined();
    expect(book.coverImageUrl).toBeUndefined();
  });

  it('leaves coverUrl unset when cover_url is absent', () => {
    const book = transformBookFromDB(baseDBBook);
    expect(book.coverUrl).toBeUndefined();
    expect(book.coverImageUrl).toBeUndefined();
  });

  it('maps collections with is_featured to BookCollectionMembership[]', () => {
    const dbBook: DBBook = {
      ...baseDBBook,
      collections: [
        { name: '曹老师书单', is_featured: false },
        { name: '推荐', is_featured: true },
      ],
    };
    const book = transformBookFromDB(dbBook);
    expect(book.collections).toEqual([
      { name: '曹老师书单', isFeatured: false },
      { name: '推荐', isFeatured: true },
    ]);
  });

  it('coerces missing/null is_featured to false', () => {
    const dbBook: DBBook = {
      ...baseDBBook,
      collections: [{ name: '未分组合集' }],
    };
    const book = transformBookFromDB(dbBook);
    expect(book.collections).toEqual([{ name: '未分组合集', isFeatured: false }]);
  });

  it('leaves collections unset for empty / null collections', () => {
    expect(transformBookFromDB({ ...baseDBBook, collections: [] }).collections).toBeUndefined();
    expect(transformBookFromDB({ ...baseDBBook, collections: null }).collections).toBeUndefined();
    expect(transformBookFromDB(baseDBBook).collections).toBeUndefined();
  });
});

describe('transformBookToDB / transformBookFromDB addedToShelfAt (shelf membership)', () => {
  const baseBook: Book = {
    hash: 'hash1',
    format: 'PDF',
    title: 'Sample Alice',
    author: 'Lewis Carroll',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  };

  it('serializes addedToShelfAt (epoch-ms) to an ISO timestamp string in the DB record', () => {
    const at = 1700000005000;
    const db = transformBookToDB({ ...baseBook, addedToShelfAt: at }, 'user1');
    expect(db.added_to_shelf_at).toBe(new Date(at).toISOString());
  });

  it('writes null (not undefined) when addedToShelfAt is absent so a cleared shelf state is persisted', () => {
    const db = transformBookToDB(baseBook, 'user1');
    // null is required: the upsert must overwrite the column to "off the shelf"
    // rather than leaving a stale timestamp on the server.
    expect(db.added_to_shelf_at).toBeNull();
  });

  it('reads added_to_shelf_at back to epoch-ms on addedToShelfAt', () => {
    const at = 1700000005000;
    const book = transformBookFromDB({
      ...({
        user_id: 'user1',
        book_hash: 'hash1',
        format: 'PDF',
        title: 'Sample Alice',
        author: 'Lewis Carroll',
        created_at: '2023-11-14T22:13:20.000Z',
        updated_at: '2023-11-14T22:13:21.000Z',
      } as DBBook),
      added_to_shelf_at: new Date(at).toISOString(),
    });
    expect(book.addedToShelfAt).toBe(at);
  });

  it('leaves addedToShelfAt undefined when added_to_shelf_at is null or absent', () => {
    const dbBase: DBBook = {
      user_id: 'user1',
      book_hash: 'hash1',
      format: 'PDF',
      title: 'Sample Alice',
      author: 'Lewis Carroll',
      created_at: '2023-11-14T22:13:20.000Z',
      updated_at: '2023-11-14T22:13:21.000Z',
    };
    expect(
      transformBookFromDB({ ...dbBase, added_to_shelf_at: null }).addedToShelfAt,
    ).toBeUndefined();
    expect(transformBookFromDB(dbBase).addedToShelfAt).toBeUndefined();
  });

  it('round-trips addedToShelfAt through the DB transform', () => {
    const at = 1700000005000;
    const db = transformBookToDB({ ...baseBook, addedToShelfAt: at }, 'user1');
    const restored = transformBookFromDB({
      ...db,
      created_at: new Date(baseBook.createdAt).toISOString(),
      updated_at: new Date(baseBook.updatedAt).toISOString(),
    });
    expect(restored.addedToShelfAt).toBe(at);
  });
});

describe('transformBookToDB / transformBookFromDB isUserImported (provenance)', () => {
  const baseBook: Book = {
    hash: 'hash1',
    format: 'PDF',
    title: 'My Imported Book',
    author: 'Me',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  };
  const dbBase: DBBook = {
    user_id: 'user1',
    book_hash: 'hash1',
    format: 'PDF',
    title: 'My Imported Book',
    author: 'Me',
    created_at: '2023-11-14T22:13:20.000Z',
    updated_at: '2023-11-14T22:13:21.000Z',
  };

  it('serializes isUserImported=true to is_user_imported true', () => {
    const db = transformBookToDB({ ...baseBook, isUserImported: true }, 'user1');
    expect(db.is_user_imported).toBe(true);
  });

  it('writes is_user_imported=false for admin books (isUserImported absent)', () => {
    // Admin-pushed books never set the flag; the column must resolve to false so
    // they stay clean (no private badge / no transfer UI).
    expect(transformBookToDB(baseBook, 'user1').is_user_imported).toBe(false);
  });

  it('reads is_user_imported back to isUserImported (null/absent → false)', () => {
    expect(transformBookFromDB({ ...dbBase, is_user_imported: true }).isUserImported).toBe(true);
    expect(transformBookFromDB({ ...dbBase, is_user_imported: false }).isUserImported).toBe(false);
    expect(transformBookFromDB({ ...dbBase, is_user_imported: null }).isUserImported).toBe(false);
    expect(transformBookFromDB(dbBase).isUserImported).toBe(false);
  });

  it('round-trips isUserImported through the DB transform', () => {
    const db = transformBookToDB({ ...baseBook, isUserImported: true }, 'user1');
    const restored = transformBookFromDB({
      ...db,
      created_at: new Date(baseBook.createdAt).toISOString(),
      updated_at: new Date(baseBook.updatedAt).toISOString(),
    });
    expect(restored.isUserImported).toBe(true);
  });
});

describe('transformBookConfigToDB / transformBookConfigFromDB rsvpPosition', () => {
  const baseConfig: BookConfig = {
    bookHash: 'hash1',
    updatedAt: 1700000000000,
  };

  it('serializes rsvpPosition to JSON string in DB record', () => {
    const config: BookConfig = {
      ...baseConfig,
      rsvpPosition: { cfi: 'epubcfi(/6/4!/4/2/1:0)', wordText: 'hello' },
    };
    const db = transformBookConfigToDB(config, 'user1');
    expect(db.rsvp_position).toBe(
      JSON.stringify({ cfi: 'epubcfi(/6/4!/4/2/1:0)', wordText: 'hello' }),
    );
  });

  it('omits rsvp_position when rsvpPosition is undefined', () => {
    const db = transformBookConfigToDB(baseConfig, 'user1');
    expect(db.rsvp_position).toBeUndefined();
  });

  it('deserializes rsvp_position from DB record', () => {
    const dbConfig: DBBookConfig = {
      user_id: 'user1',
      book_hash: 'hash1',
      rsvp_position: JSON.stringify({ cfi: 'epubcfi(/6/4!/4/2/1:0)', wordText: 'hello' }),
      updated_at: '2023-11-14T22:13:20.000Z',
    };
    const config = transformBookConfigFromDB(dbConfig);
    expect(config.rsvpPosition).toEqual({ cfi: 'epubcfi(/6/4!/4/2/1:0)', wordText: 'hello' });
  });

  it('leaves rsvpPosition undefined when rsvp_position is absent from DB', () => {
    const dbConfig: DBBookConfig = {
      user_id: 'user1',
      book_hash: 'hash1',
      updated_at: '2023-11-14T22:13:20.000Z',
    };
    const config = transformBookConfigFromDB(dbConfig);
    expect(config.rsvpPosition).toBeUndefined();
  });

  it('round-trips rsvpPosition through DB transform', () => {
    const config: BookConfig = {
      ...baseConfig,
      rsvpPosition: { cfi: 'epubcfi(/6/8!/4/2/3:5)', wordText: 'world' },
    };
    const db = transformBookConfigToDB(config, 'user1');
    // Simulate what DB returns (updated_at as ISO string)
    const dbRecord: DBBookConfig = { ...db, updated_at: new Date(config.updatedAt).toISOString() };
    const restored = transformBookConfigFromDB(dbRecord);
    expect(restored.rsvpPosition).toEqual(config.rsvpPosition);
  });
});
