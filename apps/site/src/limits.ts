import type { EntrypadSettings } from "@entrypad/core";

/**
 * The size limit on what the editor and the embed read: the book in a
 * share link, an opened or dropped file, and a paste. lz-string links can
 * expand a thousandfold, so a short link could otherwise hand the page
 * megabytes of text to read on every keystroke. Text is measured in
 * characters and files in bytes, against `sharing.sizeLimit` megabytes.
 */

type Limited = Pick<EntrypadSettings, "sharing">;

const MEGABYTE = 1_000_000;

/** A size as the messages show it, such as "3.4 MB". */
export const megabytes = (size: number) => `${(size / MEGABYTE).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

/** The limit in characters or bytes. */
export const sizeLimit = (settings: Limited) => settings.sharing.sizeLimit * MEGABYTE;

/** Whether something of this size is over the limit. */
export const tooLarge = (size: number, settings: Limited) => size > sizeLimit(settings);

/** Why the editor didn't open the book in a share link. */
export const linkTooLarge = (size: number, settings: Limited) =>
  `The book in this link is ${megabytes(size)}, more than the ${megabytes(sizeLimit(settings))} Entrypad opens. To open it anyway, raise the limit in Settings and open the link again.`;

/** Why the embed shows no book. */
export const embedTooLarge = (size: number, settings: Limited) =>
  `The book in this link is ${megabytes(size)}, more than the ${megabytes(sizeLimit(settings))} an embed shows.`;

/** Why a file wasn't read. */
export const fileTooLarge = (name: string, size: number, settings: Limited) =>
  `${name} is ${megabytes(size)}, more than the ${megabytes(sizeLimit(settings))} Entrypad opens. Split it into smaller files, or raise the limit in Settings.`;

/** Why a paste was refused. */
export const pasteTooLarge = (size: number, settings: Limited) =>
  `The pasted text is ${megabytes(size)}, more than the ${megabytes(sizeLimit(settings))} Entrypad takes at once. Paste less at a time, or raise the limit in Settings.`;
