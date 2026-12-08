declare const __ENTRYPAD_FAULTS__: boolean;

/**
 * Lets the browser tests make one part of a page fail on purpose, to check
 * the rest of the page survives it: a line `# fault: <part>` in the book
 * makes that part throw. Only the test build has this (`ENTRYPAD_PROFILE=1`,
 * see vite.config.ts); in every other build the check is a constant false
 * and is left out.
 */
export function fault(part: string, text: string): void {
  if (__ENTRYPAD_FAULTS__ && text.split(/\r\n?|\n/).includes(`# fault: ${part}`)) {
    throw new Error(`A failure the browser tests asked for, in ${part}`);
  }
}
