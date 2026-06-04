import { Book } from '@/types/book';

/**
 * WeRead-style "add to shelf?" prompt decision.
 *
 * Returns true when an *active* close-to-library action should first ask the
 * user whether to add the book to their personal shelf. The only condition is
 * that the book exists and is not already on the shelf (`addedToShelfAt`
 * falsy). Books already on the shelf — and the silent app-quit/refresh close
 * paths, which never call this — are not prompted.
 *
 * Readonly/admin-pushed books are intentionally promptable: shelf membership is
 * a per-user marker independent of whether the user uploaded the book.
 */
export const shouldPromptAddToShelf = (book: Book | null | undefined): boolean => {
  if (!book) return false;
  return !book.addedToShelfAt;
};
