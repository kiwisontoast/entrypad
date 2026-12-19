import { diagnosticCodes, diagnosticDefaults, diagnosticLabels } from "./diagnostics.js";
import type { DiagnosticCode, Severity } from "./diagnostics.js";
import { packsVersion, registeredPacks } from "./packs.js";

/**
 * Every choice Entrypad makes on the user's behalf is a setting with a
 * default. Nothing is hard-wired: the parser, the rules, the autofixes and
 * the visuals all read from here.
 */
export interface EntrypadSettings {
  book: {
    /** Show amounts in whole dollars or with cents. */
    decimals: 0 | 2;
  };
  parsing: {
    /** Columns a tab advances to (the next multiple of this). */
    tabWidth: number;
    /** How to read a date like 1/3. */
    dateOrder: "month-first" | "day-first";
    /** A date without a year stays inside the book's period. */
    yearFromPeriod: boolean;
    /** A date without a year follows the nearest dated entry above it, moving into the next year when it would otherwise come before it. */
    yearFromPreviousEntry: boolean;
    /** Lines starting with # are comments. */
    hashComments: boolean;
    /** Lines starting with ; are comments, as in hledger. */
    semicolonComments: boolean;
    /** Allow a comment after the content on the same line. */
    endOfLineComments: boolean;
    /** A memo wrapped in double quotes is read without them, so it can hold a colon and slash or square brackets. */
    quotedMemos: boolean;
    /** Treat non-breaking spaces (common in text pasted from Word) as ordinary spaces. */
    normalizeSpaces: boolean;
    /** A blank line ends the entry above it. */
    blankLineEndsEntry: boolean;
    /** Accept 10k for 10,000. */
    thousandsSuffix: boolean;
    /** How to read an amount written as negative or in parentheses. */
    negativeAmounts: "same-side" | "other-side" | "invalid";
    /** In the one-line form, when a comma separates two postings. */
    oneLineCommas: "after-amount" | "always";
    /** Which book line counts when a file has several. */
    duplicateBook: "last-wins" | "first-wins";
  };
  accounts: {
    ignoreCase: boolean;
    /** Runs of spaces in a name count as one. */
    collapseSpaces: boolean;
    matchAliases: boolean;
    /** Match an account by its id, e.g. accounts-receivable. */
    matchIds: boolean;
  };
  autofix: {
    /** Fill in the one blank amount that balances an entry. */
    inferBlankAmount: boolean;
    /** Offer the nearest account name for an unknown one. */
    suggestNearestAccount: boolean;
    /** Offer an amount written as in another country, or with a plus sign or currency code, as the shorthand writes it. */
    suggestAmountFormat: boolean;
  };
  diagnostics: Record<DiagnosticCode, Severity>;
  schedules: {
    /** Whether the month an asset is placed in service is depreciated in full, or depreciation starts the month after. */
    firstMonth: "full-month" | "next-month";
    /**
     * The month a fiscal year starts in, by which straight-line depreciation is
     * shared out and yearly rows are drawn: `period` takes it from a book whose
     * period is a whole number of years, and is otherwise January.
     */
    fiscalYearStart:
      | "period"
      | "january"
      | "february"
      | "march"
      | "april"
      | "may"
      | "june"
      | "july"
      | "august"
      | "september"
      | "october"
      | "november"
      | "december";
  };
  hledger: {
    /** How imported account names are matched to the chart. */
    importMatch: "last-segment" | "full-name";
    /** Keep directives Entrypad doesn't use as comments. */
    keepUnsupportedAsComments: boolean;
    /** How accounts are named in an exported journal. */
    exportAccountNames: "type-prefixed" | "plain";
    /** Write a $ before exported amounts. */
    exportCurrencySymbol: boolean;
  };
  balanceSheet: {
    /** Show each overdrawn cash account as a bank overdraft, or net the cash accounts and show one only when their total is negative. */
    overdrafts: "per-account" | "net";
    /** Show the parts of a balance that a pack places in other sections there, such as a loan's current and long-term portions. */
    splitBalances: boolean;
  };
  cashFlow: {
    /** Place an untagged entry that moves cash by the accounts on its other side. */
    inferSections: boolean;
    /** Split an untagged entry's cash between sections by its lines, rather than putting all of it in the section with the largest share. */
    splitEntries: boolean;
    /** A payment or collection of a current balance takes the section of the entry that created the balance, rather than operating. */
    traceBalances: boolean;
    /** By the direct method, cash paid to suppliers and to employees as one class, or as two. */
    suppliersAndEmployees: "combined" | "separate";
    /** By the direct method, show the reconciliation of net income to net cash from operating activities beneath the statement. */
    reconciliation: boolean;
    /** By the indirect method, show the interest and income taxes paid beneath the statement. */
    supplemental: boolean;
  };
  spreadsheet: {
    /** How pasted rows are grouped into entries. */
    groupRows: "auto" | "blank-rows" | "date-and-memo";
    /** With a single Amount column and no Dr/Cr column, which sign is a credit. */
    amountSigns: "negative-credit" | "negative-debit";
    /** What the editor does with rows pasted from a spreadsheet: convert them, always show the columns first, or paste them as text. */
    pasteRows: "convert" | "preview" | "off";
  };
  display: {
    /** Draw squiggles in the editor. */
    showDiagnostics: boolean;
    /** Draw the unchanging parts of a visual as memoised components (faster drags). */
    staticPartsAsComponents: boolean;
    /** Make each drag follow one finger and abandon drags the browser cancels. */
    singlePointerDrags: boolean;
    /** A finger on an empty part of a visual scrolls and zooms the page. */
    touchScroll: boolean;
    /** The method the cash flow statement starts with, unless a show line names one. */
    cashFlowMethod: "indirect" | "direct";
    /** Whether a depreciation schedule starts with a row per year or per month. */
    scheduleGrain: "year" | "month";
    /** In a whole-dollar book, round each statement column so its lines add up to its total. */
    footColumns: boolean;
    /** In a book that spans several months, show the entry cards one month at a time. */
    cardsByMonth: boolean;
    /** Whether the visuals animate a change: as the device's reduced motion setting says, never (`reduced`), or always (`full`). */
    motion: "system" | "reduced" | "full";
  };
  export: {
    /** Include squiggles in exported files. */
    includeDiagnostics: boolean;
    /** Pixel density of PNG exports. */
    pngScale: 1 | 2 | 3;
    /** Embed fonts in SVG exports so slides render them exactly. */
    embedFonts: boolean;
    /** How long each entry stays on screen in a step-through GIF, in seconds. */
    gifSecondsPerEntry: 1 | 1.5 | 2 | 3;
    /** The most entries a step-through GIF shows; a longer book's GIF stops after this many. */
    gifMaxEntries: 10 | 25 | 50 | 100 | 250;
  };
  sharing: {
    /** Suggest a file instead of a link above this many characters. */
    linkWarningLength: number;
    /** Refuse a shared link's book, an opened file or pasted rows larger than this many megabytes. */
    sizeLimit: number;
  };
  editor: {
    /** Keep a copy of the text in the browser tab, so a reload or a failure in the page doesn't lose it. */
    keepTextInTab: boolean;
  };

  /** The editor on phones and tablets. */
  touch: {
    /** Use the touch layouts when the main pointer is a finger, always, or never. */
    layout: "auto" | "touch" | "desktop";
    /** The tab a phone opens on. */
    startTab: "entries" | "new-entry" | "visuals" | "text";
    /** Size of the shorthand text on touch layouts, in CSS pixels; under 16, iOS zooms in on it. */
    textSize: number;
    /** Line numbers beside the shorthand on touch layouts. */
    lineNumbers: boolean;
    /** Keys for Dr, Cr, indenting and new entries above the on-screen keyboard. */
    keyBar: boolean;
    /** The text editor on touch layouts: CodeMirror, or a plain text box if CodeMirror misbehaves on a device. */
    textEditor: "codemirror" | "plain";
    /** What a tap on a posting or entry card line does on touch layouts: show the action bar, or open the entry form. */
    tapAction: "select" | "edit";
    /** Drag with a finger. When off, a finger on a visual scrolls; taps still work. */
    dragging: boolean;
    /** The touch area of each drag handle on touch layouts, in CSS pixels; rows are at least 24 apart. */
    handleSize: 24 | 32 | 44;
  };

  /** The editor's form for adding and changing entries. */
  entryForm: {
    /** After saving, close the form or start another entry. */
    afterSave: "close" | "new-entry";
    /** A date picker, or a text field read like the shorthand (1/3 is January 3). */
    datePicker: "native" | "text";
    /** The date a new entry starts with. */
    newEntryDate: "last-entry" | "today" | "period-start";
    /** Where a new entry goes in the text. */
    newEntryPosition: "date-order" | "end";
    /** Move an entry whose date changes into date order. */
    moveOnDateChange: boolean;
    /** The order of the account picker's list. */
    accountOrder: "recent" | "chart" | "name";
    /** Let the phone correct and capitalize the memo. */
    memoAutocorrect: boolean;
    /** Ask before deleting an entry. */
    confirmDelete: boolean;
    /** How long the note after a save or delete stays, with its Undo button; 0 hides it. */
    toastSeconds: number;
  };
}

/** Settings that change how a book is read travel with the file; the rest are personal. */
export type SettingScope = "file" | "app";

export type SettingValue = boolean | number | string;

interface SpecBase {
  /** Dotted path, e.g. "parsing.tabWidth". */
  key: string;
  group: string;
  label: string;
  description: string;
  scope: SettingScope;
}

export type SettingSpec = SpecBase &
  (
    | { type: "boolean" }
    | { type: "choice"; choices: readonly { value: string | number; label: string }[] }
    | { type: "number"; min: number; max: number; step: number }
  );

/**
 * The defaults, including those of every registered pack: a pack's checks
 * under `diagnostics`, and its settings in sections of their own (for
 * example `dcf`), which packs read with `getSetting`.
 */
export function defaultSettings(): EntrypadSettings {
  const settings = coreDefaults();
  const sections = settings as unknown as Record<string, Record<string, SettingValue>>;
  for (const pack of registeredPacks()) {
    for (const check of pack.checks ?? []) sections.diagnostics![check.code] = check.severity;
    for (const spec of pack.settings ?? []) {
      const [group, name] = splitKey(spec.key);
      (sections[group] ??= {})[name] = spec.default;
    }
  }
  return settings;
}

function coreDefaults(): EntrypadSettings {
  return {
    book: { decimals: 0 },
    parsing: {
      tabWidth: 4,
      dateOrder: "month-first",
      yearFromPeriod: true,
      yearFromPreviousEntry: true,
      hashComments: true,
      semicolonComments: true,
      endOfLineComments: false,
      quotedMemos: true,
      normalizeSpaces: true,
      blankLineEndsEntry: true,
      thousandsSuffix: true,
      negativeAmounts: "same-side",
      oneLineCommas: "after-amount",
      duplicateBook: "last-wins",
    },
    accounts: { ignoreCase: true, collapseSpaces: true, matchAliases: true, matchIds: true },
    autofix: { inferBlankAmount: true, suggestNearestAccount: true, suggestAmountFormat: true },
    diagnostics: { ...diagnosticDefaults },
    schedules: { firstMonth: "full-month", fiscalYearStart: "period" },
    hledger: {
      importMatch: "last-segment",
      keepUnsupportedAsComments: true,
      exportAccountNames: "type-prefixed",
      exportCurrencySymbol: true,
    },
    balanceSheet: { overdrafts: "per-account", splitBalances: true },
    cashFlow: { inferSections: true, splitEntries: true, traceBalances: true, suppliersAndEmployees: "combined", reconciliation: true, supplemental: true },
    spreadsheet: { groupRows: "auto", amountSigns: "negative-credit", pasteRows: "convert" },
    display: {
      showDiagnostics: true,
      staticPartsAsComponents: true,
      singlePointerDrags: true,
      touchScroll: true,
      cashFlowMethod: "indirect",
      scheduleGrain: "year",
      footColumns: true,
      cardsByMonth: true,
      motion: "system",
    },
    export: { includeDiagnostics: false, pngScale: 2, embedFonts: true, gifSecondsPerEntry: 1.5, gifMaxEntries: 50 },
    sharing: { linkWarningLength: 8000, sizeLimit: 2 },
    editor: { keepTextInTab: true },

    touch: { layout: "auto", startTab: "entries", textSize: 16, lineNumbers: false, keyBar: true, textEditor: "codemirror", tapAction: "select", dragging: true, handleSize: 32 },

    entryForm: {
      afterSave: "close",
      datePicker: "native",
      newEntryDate: "last-entry",
      newEntryPosition: "date-order",
      moveOnDateChange: false,
      accountOrder: "recent",
      memoAutocorrect: true,
      confirmDelete: false,
      toastSeconds: 6,
    },
  };
}

const onOff = { type: "boolean" } as const;
const severityChoices = [
  { value: "error", label: "Error" },
  { value: "warning", label: "Warning" },
  { value: "hint", label: "Hint" },
  { value: "off", label: "Off" },
] as const;

/** Core's settings, in the order the settings screen shows them. `settingSpecs()` adds those of registered packs. */
export const settingsSpec: readonly SettingSpec[] = [
  {
    key: "book.decimals",
    group: "Book",
    label: "Amounts shown",
    description: "Whole dollars or dollars and cents. Amounts are always stored exactly.",
    scope: "file",
    type: "choice",
    choices: [
      { value: 0, label: "Whole dollars" },
      { value: 2, label: "Dollars and cents" },
    ],
  },
  {
    key: "parsing.tabWidth",
    group: "Reading the shorthand",
    label: "Tab width",
    description: "A tab advances to the next multiple of this many columns when lining up debits and credits.",
    scope: "file",
    type: "number",
    min: 1,
    max: 8,
    step: 1,
  },
  {
    key: "parsing.dateOrder",
    group: "Reading the shorthand",
    label: "Date order",
    description: "How a date like 1/3 is read.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "month-first", label: "Month first (1/3 is January 3)" },
      { value: "day-first", label: "Day first (1/3 is 1 March)" },
    ],
  },
  {
    key: "parsing.yearFromPeriod",
    group: "Reading the shorthand",
    label: "Take a missing year from the book's period",
    description:
      "A date without a year stays inside the period. If the year from the entry above would put it outside, it takes the entry above's own year when that puts it inside, or else the first year that does. With no entry above, it takes the first year that puts it inside the period.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.yearFromPreviousEntry",
    group: "Reading the shorthand",
    label: "Otherwise take it from the entry above",
    description:
      "A date without a year follows the nearest dated entry above, moving into the next year when it would otherwise come before that entry's date: Jan 3 below Dec 30, 2025 is January 3, 2026. If neither setting applies, the date takes the period's first year, or the current year when the book has no period.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.hashComments",
    group: "Reading the shorthand",
    label: "Lines starting with # are comments",
    description: "",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.semicolonComments",
    group: "Reading the shorthand",
    label: "Lines starting with ; are comments",
    description: "As in hledger and ledger journals.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.endOfLineComments",
    group: "Reading the shorthand",
    label: "Allow comments at the end of a line",
    description: "When off, a memo such as Invoice #12 is read as written.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.quotedMemos",
    group: "Reading the shorthand",
    label: "Read a memo in double quotes without the quotes",
    description: 'Lets a memo such as "Rent [March]" or "Transfer: checking / savings" be read as written. Two double quotes inside stand for one.',
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.normalizeSpaces",
    group: "Reading the shorthand",
    label: "Treat non-breaking spaces as spaces",
    description: "Text pasted from Word or a web page then lines up the way it looks.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.blankLineEndsEntry",
    group: "Reading the shorthand",
    label: "A blank line ends an entry",
    description: "When off, an entry runs until the next date line or directive.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.thousandsSuffix",
    group: "Reading the shorthand",
    label: "Accept k for thousands",
    description: "10k is read as 10,000.",
    scope: "file",
    ...onOff,
  },
  {
    key: "parsing.negativeAmounts",
    group: "Reading the shorthand",
    label: "Negative amounts",
    description: "How to read -500 or (500) on a posting line. Each case is flagged.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "same-side", label: "Read as 500 on the line's own side" },
      { value: "other-side", label: "Read as 500 on the other side" },
      { value: "invalid", label: "Treat as an unreadable amount" },
    ],
  },
  {
    key: "parsing.oneLineCommas",
    group: "Reading the shorthand",
    label: "Commas in the one-line form",
    description: "When a comma separates two postings, e.g. Cash 4000, Notes Payable 4000.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "after-amount", label: "Only after an amount (keeps names with commas whole)" },
      { value: "always", label: "Always" },
    ],
  },
  {
    key: "parsing.duplicateBook",
    group: "Reading the shorthand",
    label: "More than one book line",
    description: "Which one counts.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "last-wins", label: "The last one" },
      { value: "first-wins", label: "The first one" },
    ],
  },
  {
    key: "accounts.ignoreCase",
    group: "Matching account names",
    label: "Ignore capitalization",
    description: "",
    scope: "file",
    ...onOff,
  },
  {
    key: "accounts.collapseSpaces",
    group: "Matching account names",
    label: "Ignore extra spaces",
    description: "",
    scope: "file",
    ...onOff,
  },
  {
    key: "accounts.matchAliases",
    group: "Matching account names",
    label: "Match aliases",
    description: "A/R matches Accounts Receivable.",
    scope: "file",
    ...onOff,
  },
  {
    key: "accounts.matchIds",
    group: "Matching account names",
    label: "Match account ids",
    description: "accounts-receivable matches Accounts Receivable.",
    scope: "file",
    ...onOff,
  },
  {
    key: "autofix.inferBlankAmount",
    group: "Automatic fixes",
    label: "Fill in a blank amount",
    description: "When one line of an entry has no amount, fill in the amount that balances it.",
    scope: "file",
    ...onOff,
  },
  {
    key: "autofix.suggestNearestAccount",
    group: "Automatic fixes",
    label: "Suggest the nearest account name",
    description: "Offer a fix for an account name that isn't in the chart.",
    scope: "app",
    ...onOff,
  },
  {
    key: "autofix.suggestAmountFormat",
    group: "Automatic fixes",
    label: "Suggest how to write an amount",
    description: "Offer a fix for an amount written with a comma for cents (1.234,56 or 12,5), a plus sign or a currency code, writing it as 1,234.56.",
    scope: "app",
    ...onOff,
  },
  ...diagnosticCodes.map(
    (code): SettingSpec => ({
      key: `diagnostics.${code}`,
      group: "Checks",
      label: diagnosticLabels[code],
      description: `Code: ${code}`,
      scope: "file",
      type: "choice",
      choices: severityChoices,
    }),
  ),
  {
    key: "schedules.firstMonth",
    group: "Depreciation schedules",
    label: "The month an asset is placed in service",
    description: "Applies to straight-line and double-declining schedules. Units of production follow the units used.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "full-month", label: "Depreciate it as a full month" },
      { value: "next-month", label: "Start depreciation the month after" },
    ],
  },
  {
    key: "schedules.fiscalYearStart",
    group: "Depreciation schedules",
    label: "Fiscal year starts in",
    description:
      "Each fiscal year takes its share of an asset's depreciation, a part year included, with the cents in the year's last month, and the yearly rows follow the fiscal years. By default it starts in the month the book's period starts in when the period covers whole years, and otherwise in January.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "period", label: "As the book's period" },
      ...["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((month) => ({
        value: month.toLowerCase(),
        label: month,
      })),
    ],
  },
  {
    key: "hledger.importMatch",
    group: "hledger and ledger",
    label: "Match imported accounts by",
    description: "",
    scope: "file",
    type: "choice",
    choices: [
      { value: "last-segment", label: "The last part (assets:cash matches Cash)" },
      { value: "full-name", label: "The full name" },
    ],
  },
  {
    key: "hledger.keepUnsupportedAsComments",
    group: "hledger and ledger",
    label: "Keep unused directives as comments",
    description: "When off, they are dropped on import.",
    scope: "file",
    ...onOff,
  },
  {
    key: "hledger.exportAccountNames",
    group: "hledger and ledger",
    label: "Exported account names",
    description: "",
    scope: "file",
    type: "choice",
    choices: [
      { value: "type-prefixed", label: "With the type (assets:cash)" },
      { value: "plain", label: "As in the chart (Cash)" },
    ],
  },
  {
    key: "hledger.exportCurrencySymbol",
    group: "hledger and ledger",
    label: "Write $ before exported amounts",
    description: "",
    scope: "file",
    ...onOff,
  },
  {
    key: "balanceSheet.overdrafts",
    group: "Statements",
    label: "Overdrawn cash accounts",
    description:
      "A cash account with a credit balance is shown as a bank overdraft under current liabilities, not as negative cash. Net the accounts only if they are at the same bank, with a right of offset.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "per-account", label: "Show each overdrawn account as a bank overdraft" },
      { value: "net", label: "Net all cash accounts, and show an overdraft only if the total is negative" },
    ],
  },
  {
    key: "balanceSheet.splitBalances",
    group: "Statements",
    label: "Split a balance between current and long-term",
    description:
      "Show the part of an account's balance that falls in another section on a line there, such as a loan's principal due within 12 months as the current portion of long-term debt and the rest under long-term liabilities. When off, each account is shown whole in its own statement group. The trial balance and the cash flow statement are the same either way.",
    scope: "file",
    ...onOff,
  },
  {
    key: "cashFlow.inferSections",
    group: "Statements",
    label: "Infer the cash flow section of untagged entries",
    description:
      "An entry that moves cash without an operating, investing or financing tag is placed by the accounts on its other side. When off, it is shown under operating activities.",
    scope: "file",
    ...onOff,
  },
  {
    key: "cashFlow.splitEntries",
    group: "Statements",
    label: "Split an entry's cash between sections by its lines",
    description:
      "A loan payment's interest is shown under operating activities and its principal under financing activities. When off, all of an untagged entry's cash goes to the section with the largest share.",
    scope: "file",
    ...onOff,
  },
  {
    key: "cashFlow.traceBalances",
    group: "Statements",
    label: "Classify payments of payables and receivables by where they came from",
    description:
      "Paying for equipment bought on account is an investing activity, and paying a declared dividend is a financing activity. When off, paying or collecting any current balance is an operating activity.",
    scope: "file",
    ...onOff,
  },
  {
    key: "cashFlow.suppliersAndEmployees",
    group: "Statements",
    label: "Cash paid to suppliers and employees, by the direct method",
    description:
      "One line, as in the minimum classes US GAAP lists for the direct method, or a line for suppliers and a line for employees, a further breakdown it encourages.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "combined", label: "One line for suppliers and employees" },
      { value: "separate", label: "A line for suppliers and a line for employees" },
    ],
  },
  {
    key: "cashFlow.reconciliation",
    group: "Statements",
    label: "Show the reconciliation with the direct method",
    description:
      "Beneath a statement by the direct method, reconcile net income to net cash from operating activities, as US GAAP requires in a separate schedule. When off, the statement ends with the noncash activities.",
    scope: "file",
    ...onOff,
  },
  {
    key: "cashFlow.supplemental",
    group: "Statements",
    label: "Show interest and income taxes paid with the indirect method",
    description:
      "Beneath a statement by the indirect method, show the interest paid and the income taxes paid in the period, which US GAAP requires a company using that method to disclose. When off, the statement ends with the noncash activities.",
    scope: "file",
    ...onOff,
  },
  {
    key: "spreadsheet.groupRows",
    group: "Spreadsheet paste",
    label: "Group pasted rows into entries by",
    description: "Automatic uses the Ref column when there is one, then blank rows, then a change in date or memo.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "auto", label: "Automatic" },
      { value: "blank-rows", label: "Blank rows" },
      { value: "date-and-memo", label: "A change in date or memo" },
    ],
  },
  {
    key: "spreadsheet.amountSigns",
    group: "Spreadsheet paste",
    label: "Signs in a single Amount column",
    description: "Used when there is no Dr/Cr column.",
    scope: "file",
    type: "choice",
    choices: [
      { value: "negative-credit", label: "Negative amounts are credits" },
      { value: "negative-debit", label: "Negative amounts are debits" },
    ],
  },
  {
    key: "spreadsheet.pasteRows",
    group: "Spreadsheet paste",
    label: "Rows pasted from a spreadsheet",
    description:
      "Tab-separated rows whose first row is a header, as Excel and Google Sheets copy them. The columns are shown first whenever the header is unclear.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "convert", label: "Convert them into entries" },
      { value: "preview", label: "Convert them, always showing the columns first" },
      { value: "off", label: "Paste them as text" },
    ],
  },
  {
    key: "display.showDiagnostics",
    group: "Display",
    label: "Show squiggles",
    description: "Underline problems in the text and on the visuals. Embeds never show them, and exports leave them out unless you include them.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.staticPartsAsComponents",
    group: "Display",
    label: "Faster dragging",
    description: "Draw the unchanging parts of each visual once instead of on every frame.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.singlePointerDrags",
    group: "Display",
    label: "One finger per drag",
    description: "Ignore other fingers during a drag, and drop a drag the browser cancels.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.touchScroll",
    group: "Display",
    label: "Scroll with a finger on visuals",
    description:
      "A finger on an empty part of a visual scrolls or zooms the page. A finger on something you can drag still drags it.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.cashFlowMethod",
    group: "Display",
    label: "Cash flow statement method",
    description: "The method the statement opens with. A show cash-flow line in the book can name the other one, and the statement has a switch.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "indirect", label: "Indirect (from net income)" },
      { value: "direct", label: "Direct (cash received and paid)" },
    ],
  },
  {
    key: "display.scheduleGrain",
    group: "Display",
    label: "Depreciation schedule rows",
    description: "Whether a schedule opens with a row for each year or each month. The schedule has a switch.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "year", label: "One row per year" },
      { value: "month", label: "One row per month" },
    ],
  },
  {
    key: "display.footColumns",
    group: "Display",
    label: "Make statement columns add up",
    description:
      "In a book shown in whole dollars, round each column of a statement so its lines add up to its total, as published financial statements do. The difference goes on a line that has cents, never on one already in whole dollars. Totals and amounts carried between statements keep their own rounding.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.cardsByMonth",
    group: "Display",
    label: "Show entry cards one month at a time",
    description:
      "In a book that spans several months, the entry cards show one month, with a picker to change it. T-accounts and statements still cover the whole book. Turning this off shows every card, which can be slow for a full year.",
    scope: "app",
    ...onOff,
  },
  {
    key: "display.motion",
    group: "Display",
    label: "Animation",
    description:
      "Whether the visuals animate a change, such as a posting sliding to another account. Reduced motion draws each change at once. Unless you choose, the editor follows your device's reduced motion setting.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "system", label: "Follow the device's setting" },
      { value: "reduced", label: "Reduce motion" },
      { value: "full", label: "Animate changes" },
    ],
  },
  {
    key: "export.includeDiagnostics",
    group: "Export",
    label: "Include squiggles in exports",
    description: "Off by default, so exported slides stay clean.",
    scope: "app",
    ...onOff,
  },
  {
    key: "export.pngScale",
    group: "Export",
    label: "PNG resolution",
    description: "",
    scope: "app",
    type: "choice",
    choices: [
      { value: 1, label: "1x" },
      { value: 2, label: "2x" },
      { value: 3, label: "3x" },
    ],
  },
  {
    key: "export.embedFonts",
    group: "Export",
    label: "Embed fonts in SVG files",
    description: "So PowerPoint and Keynote show the same lettering.",
    scope: "app",
    ...onOff,
  },
  {
    key: "export.gifSecondsPerEntry",
    group: "Export",
    label: "Time per entry in GIFs",
    description: "How long each entry stays on screen when a step-through is saved as a GIF.",
    scope: "app",
    type: "choice",
    choices: [
      { value: 1, label: "1 second" },
      { value: 1.5, label: "1.5 seconds" },
      { value: 2, label: "2 seconds" },
      { value: 3, label: "3 seconds" },
    ],
  },
  {
    key: "export.gifMaxEntries",
    group: "Export",
    label: "Most entries in a GIF",
    description: "A GIF of a longer book stops after this many entries, so it stays a sensible length and is quick to make.",
    scope: "app",
    type: "choice",
    choices: [
      { value: 10, label: "10 entries" },
      { value: 25, label: "25 entries" },
      { value: 50, label: "50 entries" },
      { value: 100, label: "100 entries" },
      { value: 250, label: "250 entries" },
    ],
  },
  {
    key: "sharing.linkWarningLength",
    group: "Sharing",
    label: "Suggest a file above this link length",
    description: "Very long links can break in some apps.",
    scope: "app",
    type: "number",
    min: 1000,
    max: 64000,
    step: 500,
  },
  {
    key: "sharing.sizeLimit",
    group: "Sharing",
    label: "Largest book to open from a link, file or paste, in MB",
    description: "Anything larger is refused, so a very large link or file can't freeze the page.",
    scope: "app",
    type: "number",
    min: 1,
    max: 20,
    step: 1,
  },
  {
    key: "editor.keepTextInTab",
    group: "Editor",
    label: "Keep the text if the page reloads",
    description:
      "The editor keeps a copy of the book's text in this browser tab, so reloading the page, or a failure in Entrypad, doesn't lose it. The copy never leaves your browser and is cleared when the tab closes.",
    scope: "app",
    ...onOff,
  },
  {
    key: "touch.layout",
    group: "Touch",
    label: "Layout for phones and tablets",
    description:
      "Automatic uses the touch layout when you're using a finger rather than a mouse, so an iPad with a trackpad can still choose the desktop one.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "auto", label: "Automatic" },
      { value: "touch", label: "Always the touch layout" },
      { value: "desktop", label: "Always the desktop layout" },
    ],
  },
  {
    key: "touch.startTab",
    group: "Touch",
    label: "Phone opens on",
    description: "What the editor shows first on a phone: the entries, a new entry's form, the visuals or the text.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "entries", label: "Entries" },
      { value: "new-entry", label: "New entry form" },
      { value: "visuals", label: "Visuals" },
      { value: "text", label: "Text" },
    ],
  },
  {
    key: "touch.textSize",
    group: "Touch",
    label: "Text size",
    description: "Size of the shorthand text in the touch layout, in pixels. Below 16, iPhones zoom in whenever you tap the text.",
    scope: "app",
    type: "number",
    min: 16,
    max: 22,
    step: 1,
  },
  {
    key: "touch.lineNumbers",
    group: "Touch",
    label: "Line numbers",
    description: "Show line numbers beside the text in the touch layout. They take up width a phone can't spare.",
    scope: "app",
    ...onOff,
  },
  {
    key: "touch.keyBar",
    group: "Touch",
    label: "Key bar above the keyboard",
    description: "Keys for Dr and Cr, indenting, a new entry, Undo and Done while you type the shorthand, with the problem under the cursor and its fixes.",
    scope: "app",
    ...onOff,
  },
  {
    key: "touch.textEditor",
    group: "Touch",
    label: "Text editor",
    description: "The plain text box has no highlighting or squiggles; problems are listed under it instead. Use it if typing in the text misbehaves on your device.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "codemirror", label: "The full editor" },
      { value: "plain", label: "A plain text box" },
    ],
  },
  {
    key: "touch.tapAction",
    group: "Touch",
    label: "Tapping a posting or entry line",
    description: "The bar offers Edit entry, Flip side, Move to account and Change amount, the same changes the drags make.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "select", label: "Shows a bar of actions" },
      { value: "edit", label: "Opens the entry form" },
    ],
  },
  {
    key: "touch.dragging",
    group: "Touch",
    label: "Drag with a finger",
    description: "Turn this off if you keep starting drags by accident. A finger on a visual then scrolls, and taps still make every change.",
    scope: "app",
    ...onOff,
  },
  {
    key: "touch.handleSize",
    group: "Touch",
    label: "Touch area of drag handles",
    description: "How much room around each thing you can drag catches a finger. Postings, card lines and statement figures are spaced this far apart, so each one's area is its whole row.",
    scope: "app",
    type: "choice",
    choices: [
      { value: 24, label: "24 pixels" },
      { value: 32, label: "32 pixels" },
      { value: 44, label: "44 pixels" },
    ],
  },
  {
    key: "entryForm.afterSave",
    group: "Entry form",
    label: "After saving an entry",
    description: "Start another entry straight away when entering a batch of receipts.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "close", label: "Close the form" },
      { value: "new-entry", label: "Start a new entry, dated like the last" },
    ],
  },
  {
    key: "entryForm.datePicker",
    group: "Entry form",
    label: "Date field",
    description: "A text field reads dates the way the shorthand does, so 1/3 is January 3.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "native", label: "The device's date picker" },
      { value: "text", label: "A text field" },
    ],
  },
  {
    key: "entryForm.newEntryDate",
    group: "Entry form",
    label: "A new entry starts on",
    description: "",
    scope: "app",
    type: "choice",
    choices: [
      { value: "last-entry", label: "The date of the last entry" },
      { value: "today", label: "Today" },
      { value: "period-start", label: "The first day of the book's period" },
    ],
  },
  {
    key: "entryForm.newEntryPosition",
    group: "Entry form",
    label: "Where a new entry goes",
    description: "In date order, a new entry goes after the last entry dated on or before it, so the text reads as a journal.",
    scope: "app",
    type: "choice",
    choices: [
      { value: "date-order", label: "In date order" },
      { value: "end", label: "At the end of the text" },
    ],
  },
  {
    key: "entryForm.moveOnDateChange",
    group: "Entry form",
    label: "Move an entry when its date changes",
    description: "Put it back in date order. When off, it stays where it is in the text.",
    scope: "app",
    ...onOff,
  },
  {
    key: "entryForm.accountOrder",
    group: "Entry form",
    label: "Account list order",
    description: "",
    scope: "app",
    type: "choice",
    choices: [
      { value: "recent", label: "Recently used first, then the chart" },
      { value: "chart", label: "As in the chart" },
      { value: "name", label: "By name" },
    ],
  },
  {
    key: "entryForm.memoAutocorrect",
    group: "Entry form",
    label: "Autocorrect the memo",
    description: "Let the keyboard correct and capitalize the memo. Account names and amounts are never corrected.",
    scope: "app",
    ...onOff,
  },
  {
    key: "entryForm.confirmDelete",
    group: "Entry form",
    label: "Ask before deleting an entry",
    description: "Either way, Undo brings a deleted entry back.",
    scope: "app",
    ...onOff,
  },
  {
    key: "entryForm.toastSeconds",
    group: "Entry form",
    label: "Seconds to show the note after a save",
    description: "The note says what changed and has an Undo button. 0 hides it.",
    scope: "app",
    type: "number",
    min: 0,
    max: 15,
    step: 1,
  },
];

const coreSpecByKey = new Map(settingsSpec.map((s) => [s.key, s]));

let cached: { version: number; specs: readonly SettingSpec[]; byKey: Map<string, SettingSpec> } | undefined;

function allSpecs() {
  const version = packsVersion();
  if (cached?.version !== version) {
    const packSpecs = registeredPacks().flatMap((pack): SettingSpec[] => [
      ...(pack.checks ?? []).map(
        (check): SettingSpec => ({
          key: `diagnostics.${check.code}`,
          group: "Checks",
          label: check.label,
          description: `Code: ${check.code}`,
          scope: "file",
          type: "choice",
          choices: severityChoices,
        }),
      ),
      ...(pack.settings ?? []).map(({ default: _, ...spec }) => spec as SettingSpec),
    ]);
    const specs = [...settingsSpec, ...packSpecs];
    cached = { version, specs, byKey: new Map(specs.map((s) => [s.key, s])) };
  }
  return cached;
}

/** Every setting, core's and then each registered pack's, in the order the settings screen shows them. */
export function settingSpecs(): readonly SettingSpec[] {
  return registeredPacks().length ? allSpecs().specs : settingsSpec;
}

const specByKey = { get: (key: string) => coreSpecByKey.get(key) ?? (registeredPacks().length ? allSpecs().byKey.get(key) : undefined) };

export function settingSpec(key: string): SettingSpec | undefined {
  return specByKey.get(key);
}

export function getSetting(settings: EntrypadSettings, key: string): SettingValue | undefined {
  let node: unknown = settings;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "object" ? undefined : (node as SettingValue | undefined);
}

export function isValidSetting(spec: SettingSpec, value: unknown): value is SettingValue {
  switch (spec.type) {
    case "boolean":
      return typeof value === "boolean";
    case "choice":
      return spec.choices.some((c) => c.value === value);
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= spec.min &&
        value <= spec.max &&
        Number.isInteger((value - spec.min) / spec.step)
      );
  }
}

/** Returns a copy with one setting changed. Unknown keys and invalid values throw. */
export function setSetting(settings: EntrypadSettings, key: string, value: SettingValue): EntrypadSettings {
  const spec = specByKey.get(key);
  if (!spec) throw new RangeError(`Unknown setting: ${key}`);
  if (!isValidSetting(spec, value)) throw new RangeError(`Invalid value for ${key}: ${String(value)}`);
  const [group, name] = splitKey(key);
  const section = settings[group as keyof EntrypadSettings] as Record<string, SettingValue>;
  return { ...settings, [group]: { ...section, [name]: value } };
}

function splitKey(key: string): [string, string] {
  const dot = key.indexOf(".");
  return [key.slice(0, dot), key.slice(dot + 1)];
}

export interface ResolvedSettings {
  settings: EntrypadSettings;
  /** Keys that were unknown or held invalid values, and were ignored. */
  ignored: string[];
}

/**
 * Builds full settings from defaults plus overrides, e.g. saved preferences.
 * Accepts nested objects ({ parsing: { tabWidth: 2 } }) or flat dotted keys.
 * Bad entries are skipped and reported, never thrown: flag, don't block.
 */
export function resolveSettings(...layers: unknown[]): ResolvedSettings {
  let settings = defaultSettings();
  const ignored: string[] = [];
  for (const layer of layers) {
    for (const [key, value] of flatten(layer)) {
      const spec = specByKey.get(key);
      if (spec && isValidSetting(spec, value)) settings = setSetting(settings, key, value);
      else ignored.push(key);
    }
  }
  return { settings, ignored };
}

function flatten(layer: unknown, prefix = ""): [string, unknown][] {
  if (layer === null || typeof layer !== "object" || Array.isArray(layer)) return [];
  const out: [string, unknown][] = [];
  for (const [k, v] of Object.entries(layer)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) out.push(...flatten(v, key));
    else out.push([key, v]);
  }
  return out;
}

/**
 * Reads the value of a `set` line in the shorthand, e.g. `set parsing.tabWidth 2`
 * or `set autofix.inferBlankAmount off`. Returns undefined when the text isn't
 * a valid value for that setting.
 */
export function parseSettingText(spec: SettingSpec, text: string): SettingValue | undefined {
  const t = text.trim().toLowerCase();
  switch (spec.type) {
    case "boolean":
      if (["on", "true", "yes"].includes(t)) return true;
      if (["off", "false", "no"].includes(t)) return false;
      return undefined;
    case "choice": {
      const hit = spec.choices.find((c) => String(c.value).toLowerCase() === t);
      return hit?.value;
    }
    case "number": {
      const n = Number(t.replace(/,/g, ""));
      return isValidSetting(spec, n) ? n : undefined;
    }
  }
}

/** Writes a value the way a `set` line spells it. */
export function formatSettingText(value: SettingValue): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  return String(value);
}

/**
 * File settings that differ from the defaults, as `set` lines. Saving or
 * sharing a book writes these into it, so it reads the same for everyone.
 */
export function fileSettingLines(settings: EntrypadSettings): string[] {
  const defaults = defaultSettings();
  return settingSpecs()
    .filter((s) => s.scope === "file")
    .filter((s) => getSetting(settings, s.key) !== getSetting(defaults, s.key))
    .map((s) => `set ${s.key} ${formatSettingText(getSetting(settings, s.key)!)}`);
}
