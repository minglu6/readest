/**
 * Minimal OPDS 2.0 JSON serializer.
 *
 * Reference: https://drafts.opds.io/opds-2.0
 *
 * Type names + field shapes intentionally mirror the SunReader client types in
 * `apps/readest-app/src/types/opds.ts` to keep the cross-layer boundary stable.
 * If you add fields here, mirror them on the client too.
 */

import type { BookWithMetadata } from './auth';

/** Canonical OPDS 2.0 JSON content-type for a feed/catalog response. */
export const OPDS_MIME_FEED = 'application/opds+json' as const;

/** Canonical OPDS 2.0 acquisition rel (matches `apps/readest-app/src/types/opds.ts` REL.ACQ). */
export const OPDS_ACQUISITION_REL = 'http://opds-spec.org/acquisition' as const;

/** Map the internal book.format enum to a media-type for the acquisition link. */
export function mediaTypeForFormat(format: string): string {
  switch (format.toUpperCase()) {
    case 'PDF':
      return 'application/pdf';
    case 'EPUB':
      return 'application/epub+zip';
    case 'MOBI':
      return 'application/x-mobipocket-ebook';
    case 'AZW3':
      return 'application/x-mobi8-ebook';
    case 'CBZ':
      return 'application/vnd.comicbook+zip';
    default:
      return 'application/octet-stream';
  }
}

type OPDSLink = {
  rel: string;
  href: string;
  type: string;
};

type OPDSPerson = { name: string };

type OPDSPublication = {
  metadata: {
    title: string;
    author?: OPDSPerson[];
    identifier?: string;
    modified?: string;
    description?: string;
    language?: string;
  };
  links: OPDSLink[];
  images?: OPDSLink[];
};

export type OPDSFeed2 = {
  metadata: {
    title: string;
    modified: string;
  };
  links: OPDSLink[];
  publications: OPDSPublication[];
};

export type AcquisitionLinkInput = {
  href: string;
  type?: string;
};

type SerializeOPDSFeedInput = {
  title: string;
  selfHref: string;
  modified: Date;
  /** Resolver injected by the caller — keeps presigning out of the serializer. */
  acquisitionFor: (book: BookWithMetadata) => AcquisitionLinkInput;
  books: BookWithMetadata[];
  /** Optional cover URL resolver. */
  coverFor?: (book: BookWithMetadata) => AcquisitionLinkInput | undefined;
};

/**
 * Build an OPDS 2.0 feed object. The result is plain data — the route handler
 * is in charge of `JSON.stringify` and setting the response Content-Type.
 */
export function serializeOPDSFeed(input: SerializeOPDSFeedInput): OPDSFeed2 {
  const { title, selfHref, modified, acquisitionFor, books, coverFor } = input;

  const publications: OPDSPublication[] = books.map((book) => {
    const acq = acquisitionFor(book);
    const acqType = acq.type ?? mediaTypeForFormat(book.format);

    const metadata: OPDSPublication['metadata'] = { title: book.title };
    if (book.author) metadata.author = [{ name: book.author }];
    metadata.identifier = book.id;
    if (book.metadata.description) metadata.description = book.metadata.description;
    metadata.modified = book.uploadedAt.toISOString();

    const links: OPDSLink[] = [{ rel: OPDS_ACQUISITION_REL, href: acq.href, type: acqType }];

    const pub: OPDSPublication = { metadata, links };
    if (coverFor) {
      const cover = coverFor(book);
      if (cover) {
        pub.images = [
          {
            rel: 'http://opds-spec.org/image',
            href: cover.href,
            type: cover.type ?? 'image/jpeg',
          },
        ];
      }
    }
    return pub;
  });

  return {
    metadata: {
      title,
      modified: modified.toISOString(),
    },
    links: [{ rel: 'self', href: selfHref, type: OPDS_MIME_FEED }],
    publications,
  };
}
