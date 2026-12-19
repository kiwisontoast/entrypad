/**
 * Writes the sample books in this folder: a month each for four invented
 * businesses and a year for one of them, besides the pack samples the other
 * generators here write. Run it with `node examples/generate.ts` from the repo root.
 *
 * Each book comes with `<name>.expected.json`: its account balances, trial
 * balance, accounting equation and financial statements, including the
 * cash flow statement by both methods, worked out with plain
 * arithmetic on integer cents. Nothing in this file uses Entrypad's own code,
 * so the golden tests compare the parser and the derived views against an
 * independent calculation. The figures are written as dollars so they can be
 * checked by hand.
 *
 * Each transaction's cash flow activity is written down with it, by its
 * economic nature, rather than worked out from its accounts as Entrypad
 * does, so the goldens check Entrypad's classification instead of repeating it.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { budgetSamples } from "./budgets.ts";
import { cvpSamples } from "./cvp.ts";
import { writeJobSamples } from "./jobs.ts";
import { projectSamples } from "./projects.ts";
import { leaseSamples } from "./leases.ts";
import { copperlineSample } from "./copperline.ts";
import { writeVarianceSamples } from "./variances.ts";

type Kind = "asset" | "liability" | "equity" | "revenue" | "expense";
type Normal = "debit" | "credit";

/**
 * Where an account goes on the statements, as an accountant would present
 * it. Notes Payable is a short-term bank loan or note: a current liability
 * on the balance sheet, and borrowing on the cash flow statement. When it
 * holds a loan with a schedule (see LOANS), the principal due more than 12
 * months after the balance sheet date is a long-term liability instead.
 */
type Place =
  | "cash"
  | "current-asset"
  | "fixed-asset"
  | "current-liability"
  | "borrowing"
  | "stock"
  | "retained-earnings"
  | "dividends"
  | "revenue"
  | "cost-of-sales"
  | "operating-expense"
  | "other-expense"
  | "income-tax";

/** The accounts the samples use, with the type, normal balance and statement place an accountant would give them. */
const ACCOUNTS: Record<string, { kind: Kind; normal: Normal; place: Place }> = {
  Cash: { kind: "asset", normal: "debit", place: "cash" },
  "Accounts Receivable": { kind: "asset", normal: "debit", place: "current-asset" },
  "Interest Receivable": { kind: "asset", normal: "debit", place: "current-asset" },
  "Property Tax Refund Due": { kind: "asset", normal: "debit", place: "current-asset" },
  Inventory: { kind: "asset", normal: "debit", place: "current-asset" },
  Supplies: { kind: "asset", normal: "debit", place: "current-asset" },
  "Prepaid Rent": { kind: "asset", normal: "debit", place: "current-asset" },
  "Prepaid Insurance": { kind: "asset", normal: "debit", place: "current-asset" },
  Equipment: { kind: "asset", normal: "debit", place: "fixed-asset" },
  "Accumulated Depreciation, Equipment": { kind: "asset", normal: "credit", place: "fixed-asset" },
  "Accounts Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Notes Payable": { kind: "liability", normal: "credit", place: "borrowing" },
  "Wages Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Interest Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Dividends Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Utilities Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Income Taxes Payable": { kind: "liability", normal: "credit", place: "current-liability" },
  "Unearned Revenue": { kind: "liability", normal: "credit", place: "current-liability" },
  "Common Stock": { kind: "equity", normal: "credit", place: "stock" },
  "Retained Earnings": { kind: "equity", normal: "credit", place: "retained-earnings" },
  Dividends: { kind: "equity", normal: "debit", place: "dividends" },
  "Sales Revenue": { kind: "revenue", normal: "credit", place: "revenue" },
  "Service Revenue": { kind: "revenue", normal: "credit", place: "revenue" },
  "Cost of Goods Sold": { kind: "expense", normal: "debit", place: "cost-of-sales" },
  "Wages Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Rent Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Supplies Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Insurance Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Utilities Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Depreciation Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Advertising Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Property Tax Expense": { kind: "expense", normal: "debit", place: "operating-expense" },
  "Interest Expense": { kind: "expense", normal: "debit", place: "other-expense" },
  "Income Tax Expense": { kind: "expense", normal: "debit", place: "income-tax" },
};

/** Other names the shorthand may use for an account, to exercise aliases. */
const ALIASES: Record<string, string> = { "A/R": "Accounts Receivable", "A/P": "Accounts Payable" };

type Posting = [account: string, cents: number];

/**
 * The classes of operating cash receipts and payments US GAAP asks a
 * statement by the direct method to show at a minimum (ASC 230-10-45-25),
 * with cash paid to suppliers and to employees told apart.
 */
type DirectClass =
  | "customers"
  | "interest-and-dividends-received"
  | "other-receipts"
  | "suppliers"
  | "employees"
  | "interest-paid"
  | "income-taxes-paid"
  | "other-payments";

/** The order the statement lists them in, suppliers and employees together as one class. */
const DIRECT_ORDER = [
  "customers",
  "interest-and-dividends-received",
  "other-receipts",
  "suppliers-and-employees",
  "interest-paid",
  "income-taxes-paid",
  "other-payments",
] as const;

interface Txn {
  /** The month, when the book covers more than one; otherwise the book's month. */
  month?: number;
  day: number;
  memo: string;
  tags?: string[];
  /**
   * Where the transaction belongs on the statement of cash flows, by what
   * the cash was for, written here for each transaction rather
   * than worked out from its accounts: one activity, or for a payment that
   * mixes them, the cash in each (signed cents), such as a loan payment's
   * interest (operating) and principal (financing). A transaction without
   * cash has one too, for the indirect method: an accrual is operating,
   * equipment bought on account is investing, a dividend declared is financing.
   */
  activity: Section | Partial<Record<Section, number>>;
  /**
   * For a transaction with operating cash, what the cash was received or
   * paid for: its class on a statement of cash flows by the direct method,
   * written here by what the transaction was rather than worked out from
   * its accounts.
   */
  direct?: DirectClass;
  dr: Posting[];
  cr: Posting[];
  /** Write it in the one-line form. */
  oneLine?: boolean;
  /** Leave the last credit's amount blank for Entrypad to fill in. */
  blankLastCredit?: boolean;
  /**
   * The part of an investing or financing transaction settled without cash,
   * and still unsettled at the end of the book: a note given for equipment,
   * say. The statement of cash flows discloses it separately.
   */
  noncash?: number;
}

interface Business {
  slug: string;
  name: string;
  year: number;
  /** The book's first month. */
  month: number;
  /** The book's last month, when it covers more than one. */
  lastMonth?: number;
  intro: string;
  /** `account` lines for accounts outside the built-in chart. */
  accounts?: string[];
  opening?: Posting[];
  txns: Txn[];
  shows: string[];
}

/** A small seeded generator, so the books come out the same every run. */
function seeded(seed: number) {
  let state = seed;
  return (min: number, max: number) => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return min + (state % (max - min + 1));
  };
}

/** Dollars to cents, for figures typed below as whole dollars. */
const $ = (dollars: number) => dollars * 100;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function bakery(): Business {
  const sale = seeded(2026_01);
  const weekly = [7, 14, 21, 28].map((day) => ({ day, cents: sale(300_000, 450_000) }));
  return {
    slug: "sunrise-bakery",
    name: "Sunrise Bakery",
    year: 2026,
    month: 1,
    intro: "A bakery's first month: the owner's investment, ovens bought half on a note, weekly sales, a catering client and month-end adjustments.",
    txns: [
      { day: 1, memo: "Owner invests cash", activity: "financing", tags: ["financing"], dr: [["Cash", $(25_000)]], cr: [["Common Stock", $(25_000)]] },
      { day: 2, memo: "Pay January rent", activity: "operating", direct: "suppliers", dr: [["Rent Expense", $(1_800)]], cr: [["Cash", $(1_800)]], oneLine: true },
      {
        day: 3,
        memo: "Buy ovens, half cash, half note",
        activity: "investing",
        tags: ["investing"],
        noncash: $(6_000),
        dr: [["Equipment", $(12_000)]],
        cr: [
          ["Cash", $(6_000)],
          ["Notes Payable", $(6_000)],
        ],
      },
      { day: 4, memo: "Flour, sugar and boxes on account", activity: "operating", dr: [["Supplies", $(2_350)]], cr: [["A/P", $(2_350)]] },
      { day: 5, memo: "Insure the shop for a year", activity: "operating", direct: "suppliers", dr: [["Prepaid Insurance", $(1_440)]], cr: [["Cash", $(1_440)]] },
      ...weekly.slice(0, 1).map((w): Txn => ({ day: w.day, memo: "Counter sales, first week", activity: "operating", direct: "customers", dr: [["Cash", w.cents]] as Posting[], cr: [["Sales Revenue", w.cents]] as Posting[] })),
      {
        day: 10,
        memo: "Bill a catering order",
        activity: "operating",
        dr: [["A/R", $(1_250)]],
        cr: [["Sales Revenue", $(1_250)]],
        blankLastCredit: true,
      },
      ...weekly.slice(1, 2).map((w): Txn => ({ day: w.day, memo: "Counter sales, second week", activity: "operating", direct: "customers", dr: [["Cash", w.cents]] as Posting[], cr: [["Sales Revenue", w.cents]] as Posting[] })),
      { day: 15, memo: "Pay wages for the first half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(3_200)]], cr: [["Cash", $(3_200)]] },
      { day: 18, memo: "Pay part of the supplier's bill", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(1_500)]], cr: [["Cash", $(1_500)]] },
      ...weekly.slice(2, 3).map((w): Txn => ({ day: w.day, memo: "Counter sales, third week", activity: "operating", direct: "customers", dr: [["Cash", w.cents]] as Posting[], cr: [["Sales Revenue", w.cents]] as Posting[] })),
      { day: 22, memo: "Collect the catering invoice", activity: "operating", direct: "customers", dr: [["Cash", $(1_250)]], cr: [["Accounts Receivable", $(1_250)]] },
      { day: 25, memo: "Flyers for the opening", activity: "operating", direct: "suppliers", dr: [["Advertising Expense", $(300)]], cr: [["Cash", $(300)]], oneLine: true },
      ...weekly.slice(3).map((w): Txn => ({ day: w.day, memo: "Counter sales, fourth week", activity: "operating", direct: "customers", dr: [["Cash", w.cents]] as Posting[], cr: [["Sales Revenue", w.cents]] as Posting[] })),
      { day: 29, memo: "Pay wages for the second half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(3_200)]], cr: [["Cash", $(3_200)]] },
      { day: 31, memo: "Supplies used in January", activity: "operating", tags: ["adjusting"], dr: [["Supplies Expense", $(1_640)]], cr: [["Supplies", $(1_640)]] },
      { day: 31, memo: "One month of insurance", activity: "operating", tags: ["adjusting"], dr: [["Insurance Expense", $(120)]], cr: [["Prepaid Insurance", $(120)]] },
      { day: 31, memo: "Depreciate the ovens", activity: "operating", tags: ["adjusting"], dr: [["Depreciation Expense", $(200)]], cr: [["Accumulated Depreciation, Equipment", $(200)]] },
      { day: 31, memo: "Interest owed on the note", activity: "operating", tags: ["adjusting"], dr: [["Interest Expense", $(30)]], cr: [["Interest Payable", $(30)]] },
      { day: 31, memo: "January electricity, billed in February", activity: "operating", tags: ["adjusting"], dr: [["Utilities Expense", 41_075]], cr: [["Utilities Payable", 41_075]] },
    ],
    shows: ["show t-accounts: Cash, Supplies, Equipment, Accounts Payable, Sales Revenue", "show equation"],
  };
}

/**
 * The bakery's whole first year. January is the one-month book exactly;
 * each later month repeats the bakery's routine with seeded figures, sales
 * following the seasons. A mixer is bought on account in June and paid for
 * later that month, a dividend is declared and paid in December, and the
 * year's income tax is accrued at 21% of income before taxes, to the dollar.
 *
 * The note on the ovens is a bank loan repaid monthly (see LOANS): each
 * month end accrues the interest of the payment due on the 3rd of the next
 * month (January's 30 is the first), and on the 3rd the bank takes the
 * payment, recorded as two entries, one for the interest and one for the
 * principal. December's accrual stays owed at the year end.
 */
function bakeryYear(): Business {
  const january = bakery();
  const rand = seeded(2026_12);
  const txns: Txn[] = [...january.txns];
  // Average weekly counter sales against January's range, in percent.
  const season = [100, 92, 98, 102, 106, 104, 100, 98, 104, 108, 112, 126];
  // What January leaves owing or on hand.
  let supplierOwed = $(2_350) - $(1_500);
  let supplies = $(2_350) - $(1_640);
  let electricityOwed = 41_075;
  const loan = loanRows(LOANS["sunrise-bakery-2026"]![0]!);
  if (loan[0]!.interest !== $(30)) throw new Error("The loan's first interest should be January's accrual of 30");

  for (let m = 2; m <= 12; m++) {
    const last = lastDay(2026, m);
    const name = monthName(2026, m);
    const monthTxns: Txn[] = [];
    const add = (t: Txn) => monthTxns.push({ month: m, ...t });

    add({ day: 1, memo: `Pay ${name} rent`, activity: "operating", direct: "suppliers", dr: [["Rent Expense", $(1_800)]], cr: [["Cash", $(1_800)]], oneLine: true });
    if (m === 12) add({ day: 3, memo: "Declare a dividend", activity: "financing", dr: [["Dividends", $(2_000)]], cr: [["Dividends Payable", $(2_000)]] });
    // Payment m - 1 falls on the 3rd of month m: the interest is operating, the principal financing.
    const due = loan[m - 2]!;
    add({ day: 3, memo: "Loan payment, interest", activity: "operating", direct: "interest-paid", dr: [["Interest Payable", due.interest]], cr: [["Cash", due.interest]] });
    add({ day: 3, memo: "Loan payment, principal", activity: "financing", dr: [["Notes Payable", due.principal]], cr: [["Cash", due.principal]] });
    const bought = $(rand(1_800, 2_600));
    add({ day: 4, memo: "Flour, sugar and boxes on account", activity: "operating", dr: [["Supplies", bought]], cr: [["A/P", bought]] });
    supplies += bought;
    const sales = [7, 14, 21, 28].map((day) => ({ day, cents: Math.floor((rand(300_000, 450_000) * season[m - 1]! + 50) / 100) }));
    const week = ["first", "second", "third", "fourth"];
    const sale = (i: number) =>
      add({ day: sales[i]!.day, memo: `Counter sales, ${week[i]} week`, activity: "operating", direct: "customers", dr: [["Cash", sales[i]!.cents]], cr: [["Sales Revenue", sales[i]!.cents]] });
    sale(0);
    if (m === 6) add({ day: 8, memo: "Buy a mixer on account", activity: "investing", dr: [["Equipment", $(3_600)]], cr: [["A/P", $(3_600)]] });
    const catering = $(rand(600, 2_400));
    add({ day: 10, memo: "Bill a catering order", activity: "operating", dr: [["A/R", catering]], cr: [["Sales Revenue", catering]] });
    add({ day: 12, memo: `Pay ${monthName(2026, m - 1)}'s electricity`, activity: "operating", direct: "suppliers", dr: [["Utilities Payable", electricityOwed]], cr: [["Cash", electricityOwed]] });
    sale(1);
    const wages = m >= 6 && m <= 8 ? $(3_600) : m === 12 ? $(3_800) : $(3_200);
    add({ day: 15, memo: "Pay wages for the first half", activity: "operating", direct: "employees", dr: [["Wages Expense", wages]], cr: [["Cash", wages]] });
    add({ day: 18, memo: "Pay last month's supplier bill", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", supplierOwed]], cr: [["Cash", supplierOwed]] });
    supplierOwed = bought;
    if (m === 12) add({ day: 20, memo: "Pay the dividend", activity: "financing", dr: [["Dividends Payable", $(2_000)]], cr: [["Cash", $(2_000)]] });
    sale(2);
    add({ day: 24, memo: "Collect the catering invoice", activity: "operating", direct: "customers", dr: [["Cash", catering]], cr: [["Accounts Receivable", catering]] });
    if (m === 3 || m === 6 || m === 9 || m === 11) {
      const ads = $(rand(250, 400));
      add({ day: 25, memo: "Advertising", activity: "operating", direct: "suppliers", dr: [["Advertising Expense", ads]], cr: [["Cash", ads]], oneLine: true });
    }
    // Paid for apart from the month's supplies, so the payment matches the mixer's bill.
    if (m === 6) add({ day: 26, memo: "Pay for the mixer", activity: "investing", dr: [["Accounts Payable", $(3_600)]], cr: [["Cash", $(3_600)]] });
    sale(3);
    add({ day: last - 1, memo: "Pay wages for the second half", activity: "operating", direct: "employees", dr: [["Wages Expense", wages]], cr: [["Cash", wages]] });

    const used = Math.min($(rand(1_500, 2_300)), supplies - $(200));
    supplies -= used;
    add({ day: last, memo: `Supplies used in ${name}`, activity: "operating", tags: ["adjusting"], dr: [["Supplies Expense", used]], cr: [["Supplies", used]] });
    add({ day: last, memo: "One month of insurance", activity: "operating", tags: ["adjusting"], dr: [["Insurance Expense", $(120)]], cr: [["Prepaid Insurance", $(120)]] });
    add({ day: last, memo: "Depreciate the ovens", activity: "operating", tags: ["adjusting"], dr: [["Depreciation Expense", $(200)]], cr: [["Accumulated Depreciation, Equipment", $(200)]] });
    if (m >= 6) {
      add({ day: last, memo: "Depreciate the mixer", activity: "operating", tags: ["adjusting"], dr: [["Depreciation Expense", $(100)]], cr: [["Accumulated Depreciation, Equipment", $(100)]] });
    }
    // The interest of the payment due next month, payment m.
    const accrued = loan[m - 1]!.interest;
    add({ day: last, memo: "Interest owed on the note", activity: "operating", tags: ["adjusting"], dr: [["Interest Expense", accrued]], cr: [["Interest Payable", accrued]] });
    electricityOwed = rand(35_000, 52_000);
    add({
      day: last,
      memo: `${name} electricity, billed in ${m === 12 ? "January" : monthName(2026, m + 1)}`, activity: "operating",
      tags: ["adjusting"],
      dr: [["Utilities Expense", electricityOwed]],
      cr: [["Utilities Payable", electricityOwed]],
    });
    // In date order; entries on the same day keep the order above (a stable sort).
    txns.push(...monthTxns.sort((a, b) => a.day - b.day));
  }

  // Income tax on the year, worked out from the entries above.
  const signedTotal = (kind: Kind, exclude: string[] = []) =>
    txns.reduce((sum, t) => {
      const side = (ps: Posting[], sign: number) =>
        ps.reduce((s, [a, c]) => {
          const n = ALIASES[a] ?? a;
          return ACCOUNTS[n]!.kind === kind && !exclude.includes(n) ? s + sign * c : s;
        }, 0);
      return sum + side(t.dr, 1) + side(t.cr, -1);
    }, 0);
  const incomeBeforeTaxes = -signedTotal("revenue") - signedTotal("expense", ["Income Tax Expense"]);
  const tax = Math.floor((incomeBeforeTaxes * 21 + 5_000) / 10_000) * 100;
  txns.push({ month: 12, day: 31, memo: "Income tax for the year", activity: "operating", tags: ["adjusting"], dr: [["Income Tax Expense", tax]], cr: [["Income Taxes Payable", tax]] });

  return {
    slug: "sunrise-bakery-2026",
    name: "Sunrise Bakery",
    year: 2026,
    month: 1,
    lastMonth: 12,
    intro:
      "The bakery's first full year: January as in the one-month book, then eleven more months of sales, catering, supplies, wages and month-end adjustments, monthly payments on the bank loan, a mixer bought on account in June, a dividend declared and paid in December, and the year's income tax.",
    accounts: ['account "Dividends Payable" liability'],
    txns,
    shows: ["show cash-flow", "show statement-flow"],
  };
}

function bikeShop(): Business {
  const rand = seeded(2026_03);
  // Bikes sell at a markup: cost is 60% of the price, rounded to the cent.
  const sales = [7, 14, 21, 28].map((day) => {
    const price = rand(180_000, 420_000);
    return { day, price, cost: Math.round((price * 60) / 100) };
  });
  const sale = (s: (typeof sales)[number], memo: string): Txn => ({
    day: s.day,
    memo,
    activity: "operating",
    direct: "customers",
    dr: [
      ["Cash", s.price],
      ["Cost of Goods Sold", s.cost],
    ],
    cr: [
      ["Sales Revenue", s.price],
      ["Inventory", s.cost],
    ],
  });
  return {
    slug: "spoke-and-chain-bikes",
    name: "Spoke & Chain Bikes",
    year: 2026,
    month: 3,
    intro:
      "An established bike shop's March: opening balances, inventory bought on account, sales with their cost of goods sold, repairs, a customer deposit, a loan installment and a dividend charged to retained earnings.",
    opening: [
      ["Cash", $(13_000)],
      ["Inventory", $(22_000)],
      ["Equipment", $(6_000)],
      ["Accumulated Depreciation, Equipment", $(1_200)],
      ["Accounts Payable", $(4_800)],
      ["Notes Payable", $(5_000)],
      ["Common Stock", $(20_000)],
      ["Retained Earnings", $(10_000)],
    ],
    txns: [
      { day: 2, memo: "Spring stock on account", activity: "operating", dr: [["Inventory", $(9_600)]], cr: [["Accounts Payable", $(9_600)]] },
      { day: 6, memo: "Repairs paid in cash", activity: "operating", direct: "customers", dr: [["Cash", $(640)]], cr: [["Service Revenue", $(640)]], oneLine: true },
      sale(sales[0]!, "Bike sales, first week"),
      {
        day: 10,
        memo: "Club order on account", activity: "operating",
        dr: [
          ["A/R", $(3_800)],
          ["Cost of Goods Sold", $(2_280)],
        ],
        cr: [
          ["Sales Revenue", $(3_800)],
          ["Inventory", $(2_280)],
        ],
      },
      { day: 12, memo: "Pay the bike supplier", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(7_000)]], cr: [["Cash", $(7_000)]] },
      sale(sales[1]!, "Bike sales, second week"),
      { day: 15, memo: "Pay March rent", activity: "operating", direct: "suppliers", dr: [["Rent Expense", $(2_200)]], cr: [["Cash", $(2_200)]], oneLine: true },
      { day: 15, memo: "Pay wages for the first half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_600)]], cr: [["Cash", $(2_600)]] },
      {
        day: 16,
        memo: "Pay the March installment on the bank loan",
        // Interest paid is operating and the principal repaid is financing: 6% a year on 5,000 is 25 a month.
        activity: { operating: -$(25), financing: -$(400) },
        direct: "interest-paid",
        dr: [
          ["Notes Payable", $(400)],
          ["Interest Expense", $(25)],
        ],
        cr: [["Cash", $(425)]],
      },
      { day: 20, memo: "Club pays part of its order", activity: "operating", direct: "customers", dr: [["Cash", $(2_000)]], cr: [["Accounts Receivable", $(2_000)]] },
      sale(sales[2]!, "Bike sales, third week"),
      { day: 24, memo: "Deposit on a custom build", activity: "operating", direct: "customers", tags: ["operating"], dr: [["Cash", $(1_500)]], cr: [["Unearned Revenue", $(1_500)]] },
      { day: 27, memo: "Pay a dividend", activity: "financing", dr: [["Retained Earnings", $(1_000)]], cr: [["Cash", $(1_000)]] },
      sale(sales[3]!, "Bike sales, fourth week"),
      { day: 31, memo: "Pay the electricity bill", activity: "operating", direct: "suppliers", dr: [["Utilities Expense", 38_540]], cr: [["Cash", 38_540]], blankLastCredit: true },
      { day: 31, memo: "Pay wages for the second half", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_600)]], cr: [["Cash", $(2_600)]] },
      { day: 31, memo: "Depreciate the workshop tools", activity: "operating", tags: ["adjusting"], dr: [["Depreciation Expense", $(100)]], cr: [["Accumulated Depreciation, Equipment", $(100)]] },
      { day: 31, memo: "Wages earned but not yet paid", activity: "operating", tags: ["adjusting"], dr: [["Wages Expense", $(520)]], cr: [["Wages Payable", $(520)]] },
    ],
    shows: ["show t-accounts: Cash, Inventory, Accounts Receivable, Accounts Payable, Cost of Goods Sold", "show equation"],
  };
}

function consulting(): Business {
  const rand = seeded(2026_04);
  const firstBill = rand(650_000, 900_000);
  const secondBill = rand(650_000, 900_000);
  const collected = Math.round((firstBill * 75) / 100);
  // Month-end adjustments, worked out the way an accountant would.
  const retainerEarned = $(9_000) / 3; // a quarter's retainer, one month of three
  const depreciation = Math.round($(4_800) / 36); // laptops over three years
  const interest = Math.round(($(10_000) * 6 * 10) / (100 * 12 * 30)); // 6% a year, 10 days of April
  const unbilled = $(1_600);
  const revenue = firstBill + secondBill + retainerEarned + unbilled;
  const expenses = $(2_750) * 2 + $(1_200) + $(190) + depreciation + interest;
  const tax = Math.round(((revenue - expenses) * 21) / 100);
  return {
    slug: "northfield-advisory",
    name: "Northfield Advisory",
    year: 2026,
    month: 4,
    intro: "A consulting firm's first month: a quarterly retainer received in advance, client billing and collection, a bank loan, and accruals including income tax.",
    txns: [
      { day: 1, memo: "Founders invest cash", activity: "financing", tags: ["financing"], dr: [["Cash", $(15_000)]], cr: [["Common Stock", $(15_000)]] },
      { day: 1, memo: "Second-quarter retainer received", activity: "operating", direct: "customers", tags: ["operating"], dr: [["Cash", $(9_000)]], cr: [["Unearned Revenue", $(9_000)]] },
      { day: 2, memo: "Buy laptops", activity: "investing", tags: ["investing"], dr: [["Equipment", $(4_800)]], cr: [["Cash", $(4_800)]], oneLine: true },
      { day: 3, memo: "Prepay six months of rent", activity: "operating", direct: "suppliers", dr: [["Prepaid Rent", $(7_200)]], cr: [["Cash", $(7_200)]] },
      { day: 6, memo: "Office supplies on account", activity: "operating", dr: [["Supplies", $(480)]], cr: [["Accounts Payable", $(480)]] },
      { day: 10, memo: "Bill clients for the first ten days", activity: "operating", dr: [["A/R", firstBill]], cr: [["Service Revenue", firstBill]] },
      { day: 14, memo: "Pay the analyst", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_750)]], cr: [["Cash", $(2_750)]] },
      { day: 17, memo: "Clients pay most of the first bill", activity: "operating", direct: "customers", dr: [["Cash", collected]], cr: [["Accounts Receivable", collected]] },
      { day: 20, memo: "Bank loan at 6%", activity: "financing", tags: ["financing"], dr: [["Cash", $(10_000)]], cr: [["Notes Payable", $(10_000)]] },
      { day: 22, memo: "Pay for the supplies", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(480)]], cr: [["Cash", $(480)]], oneLine: true },
      { day: 24, memo: "Bill clients for the next two weeks", activity: "operating", dr: [["Accounts Receivable", secondBill]], cr: [["Service Revenue", secondBill]], blankLastCredit: true },
      { day: 28, memo: "Pay the analyst", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_750)]], cr: [["Cash", $(2_750)]] },
      { day: 30, memo: "One month of the retainer earned", activity: "operating", tags: ["adjusting"], dr: [["Unearned Revenue", retainerEarned]], cr: [["Service Revenue", retainerEarned]] },
      { day: 30, memo: "One month of rent used", activity: "operating", tags: ["adjusting"], dr: [["Rent Expense", $(1_200)]], cr: [["Prepaid Rent", $(1_200)]] },
      { day: 30, memo: "Supplies used", activity: "operating", tags: ["adjusting"], dr: [["Supplies Expense", $(190)]], cr: [["Supplies", $(190)]] },
      { day: 30, memo: "Depreciate the laptops", activity: "operating", tags: ["adjusting"], dr: [["Depreciation Expense", depreciation]], cr: [["Accumulated Depreciation, Equipment", depreciation]] },
      { day: 30, memo: "Interest on the loan to date", activity: "operating", tags: ["adjusting"], dr: [["Interest Expense", interest]], cr: [["Interest Payable", interest]] },
      { day: 30, memo: "Work done but not yet billed", activity: "operating", tags: ["adjusting"], dr: [["Accounts Receivable", unbilled]], cr: [["Service Revenue", unbilled]] },
      { day: 30, memo: "Income tax on April's profit at 21%", activity: "operating", tags: ["adjusting"], dr: [["Income Tax Expense", tax]], cr: [["Income Taxes Payable", tax]] },
    ],
    shows: ["show t-accounts: Cash, Accounts Receivable, Unearned Revenue, Service Revenue", "show equation"],
  };
}

/**
 * A print shop's June, with operating cash in every class the direct method
 * lists: interest received on a savings certificate, a property tax refund
 * (other cash received), last year's income tax and the interest owed paid,
 * and this year's property tax (other cash paid), besides customers,
 * suppliers and employees. Each amount is a round figure, checked by hand.
 */
function printShop(): Business {
  const revenue = $(5_640) + $(3_250) + $(4_980);
  const expenses = $(2_400) + $(2_300) * 2 + $(1_120) + $(2_050);
  const tax = Math.round(((revenue - expenses) * 21) / 100); // 21% of 3,700: 777
  return {
    slug: "harbor-street-print",
    name: "Harbor Street Print Shop",
    year: 2026,
    month: 6,
    intro:
      "A print shop's June: interest received on a savings certificate, a property tax refund, last year's income tax and interest paid, and this year's property tax, besides its customers, suppliers and press operator.",
    accounts: ['account "Property Tax Refund Due" asset', 'account "Property Tax Expense" expense'],
    opening: [
      ["Cash", $(18_000)],
      ["Accounts Receivable", $(4_200)],
      ["Interest Receivable", $(150)],
      ["Property Tax Refund Due", $(380)],
      ["Supplies", $(2_600)],
      ["Accounts Payable", $(1_900)],
      ["Interest Payable", $(90)],
      ["Income Taxes Payable", $(3_100)],
      ["Common Stock", $(15_000)],
      ["Retained Earnings", $(5_240)],
    ],
    txns: [
      { day: 1, memo: "Pay June rent", activity: "operating", direct: "suppliers", dr: [["Rent Expense", $(2_400)]], cr: [["Cash", $(2_400)]], oneLine: true },
      { day: 3, memo: "Collect the opening receivables", activity: "operating", direct: "customers", dr: [["Cash", $(4_200)]], cr: [["Accounts Receivable", $(4_200)]] },
      { day: 5, memo: "Interest on the savings certificate", activity: "operating", direct: "interest-and-dividends-received", dr: [["Cash", $(150)]], cr: [["Interest Receivable", $(150)]] },
      { day: 8, memo: "Print jobs paid in cash", activity: "operating", direct: "customers", dr: [["Cash", $(5_640)]], cr: [["Service Revenue", $(5_640)]] },
      { day: 10, memo: "Paper and ink on account", activity: "operating", dr: [["Supplies", $(1_850)]], cr: [["Accounts Payable", $(1_850)]] },
      { day: 12, memo: "Pay the paper supplier's May bill", activity: "operating", direct: "suppliers", dr: [["Accounts Payable", $(1_900)]], cr: [["Cash", $(1_900)]] },
      { day: 15, memo: "Pay the press operator", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_300)]], cr: [["Cash", $(2_300)]] },
      { day: 15, memo: "Pay last year's income tax", activity: "operating", direct: "income-taxes-paid", dr: [["Income Taxes Payable", $(3_100)]], cr: [["Cash", $(3_100)]] },
      { day: 16, memo: "Pay the interest owed on the repaid press loan", activity: "operating", direct: "interest-paid", dr: [["Interest Payable", $(90)]], cr: [["Cash", $(90)]] },
      { day: 18, memo: "County refunds last year's property tax overpayment", activity: "operating", direct: "other-receipts", dr: [["Cash", $(380)]], cr: [["Property Tax Refund Due", $(380)]] },
      { day: 20, memo: "Bill a wedding order", activity: "operating", dr: [["Accounts Receivable", $(3_250)]], cr: [["Service Revenue", $(3_250)]] },
      { day: 22, memo: "Print jobs paid in cash", activity: "operating", direct: "customers", dr: [["Cash", $(4_980)]], cr: [["Service Revenue", $(4_980)]] },
      { day: 25, memo: "Pay the second half of the property tax", activity: "operating", direct: "other-payments", dr: [["Property Tax Expense", $(1_120)]], cr: [["Cash", $(1_120)]] },
      { day: 29, memo: "Pay the press operator", activity: "operating", direct: "employees", dr: [["Wages Expense", $(2_300)]], cr: [["Cash", $(2_300)]] },
      { day: 30, memo: "Supplies used", activity: "operating", tags: ["adjusting"], dr: [["Supplies Expense", $(2_050)]], cr: [["Supplies", $(2_050)]] },
      { day: 30, memo: "Income tax on June's profit at 21%", activity: "operating", tags: ["adjusting"], dr: [["Income Tax Expense", tax]], cr: [["Income Taxes Payable", tax]] },
    ],
    shows: ["show t-accounts: Cash, Interest Receivable, Property Tax Refund Due, Income Taxes Payable", "show equation"],
  };
}

/** Cents as the shorthand writes them: 10,000 or 1,234.56. */
function money(cents: number): string {
  const whole = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = cents % 100;
  return frac ? `${whole}.${String(frac).padStart(2, "0")}` : whole;
}

/** Cents as the expected figures write them: always two decimals, a minus sign if negative. */
function dollars(cents: number): string {
  return (cents < 0 ? "-" : "") + money(Math.abs(cents)).replace(/^([\d,]+)$/, "$1.00");
}

const pad2 = (n: number) => String(n).padStart(2, "0");

const monthName = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });

/** The book's period as ISO dates. */
function periodOf(b: Business) {
  const lastMonth = b.lastMonth ?? b.month;
  return { start: `${b.year}-${pad2(b.month)}-01`, end: `${b.year}-${pad2(lastMonth)}-${pad2(lastDay(b.year, lastMonth))}` };
}

function writeShorthand(b: Business): string {
  const period = periodOf(b);
  const out: string[] = [
    b.lastMonth ? `# ${b.name}, ${b.year}` : `# ${b.name}, ${monthName(b.year, b.month)} ${b.year}`,
    `# ${b.intro}`,
    `book "${b.name}" period ${period.start}..${period.end}`,
    ...(b.accounts ?? []),
    ...assetLines(b),
    ...loanLines(b),
    "",
  ];
  if (b.opening) {
    for (const [account, cents] of b.opening) out.push(`open ${account} ${money(cents)}`);
    out.push("");
  }
  for (const t of b.txns) {
    const date = `${MONTHS[(t.month ?? b.month) - 1]} ${t.day}`.padEnd(6);
    const tags = t.tags?.length ? `   [${t.tags.join(", ")}]` : "";
    if (t.oneLine) {
      const side = (ps: Posting[]) => ps.map(([a, c]) => `${a} ${money(c)}`).join(", ");
      out.push(`${date} ${t.memo}${tags}: ${side(t.dr)} / ${side(t.cr)}`, "");
      continue;
    }
    out.push(`${date} ${t.memo}${tags}`);
    const width = Math.max(...[...t.dr, ...t.cr].map(([a]) => a.length)) + 4;
    for (const [account, cents] of t.dr) out.push(`  ${account.padEnd(width)}${money(cents).padStart(10)}`);
    t.cr.forEach(([account, cents], i) => {
      const blank = t.blankLastCredit && i === t.cr.length - 1;
      out.push(blank ? `      ${account}` : `      ${account.padEnd(width)}${" ".repeat(10)}${money(cents).padStart(10)}`);
    });
    out.push("");
  }
  out.push(...b.shows);
  return out.join("\n") + "\n";
}

export interface Expected {
  book: string;
  period: { start: string; end: string };
  entries: number;
  /** Closing balance of every account used, on its normal side; a minus sign means an abnormal balance. */
  balances: Record<string, string>;
  trialBalance: {
    debits: string;
    credits: string;
    /** Each account with a balance, in the column it falls in. */
    rows: Record<string, { debit: string } | { credit: string }>;
  };
  equation: { assets: string; liabilities: string; equity: string; netIncome: string };
  incomeStatement: {
    revenue: string;
    costOfSales: string;
    grossProfit: string;
    operatingExpenses: string;
    operatingIncome: string;
    otherExpenses: string;
    incomeBeforeTaxes: string;
    incomeTaxes: string;
    netIncome: string;
  };
  retainedEarnings: { beginning: string; netIncome: string; dividends: string; ending: string };
  balanceSheet: {
    currentAssets: string;
    propertyPlantEquipment: string;
    totalAssets: string;
    currentLiabilities: string;
    /** The principal of the books' scheduled loans due more than 12 months after the end of the period. */
    longTermLiabilities: string;
    totalLiabilities: string;
    contributedCapital: string;
    retainedEarnings: string;
    totalEquity: string;
    totalLiabilitiesAndEquity: string;
  };
  cashFlow: {
    operating: string;
    investing: string;
    financing: string;
    netChange: string;
    beginningCash: string;
    endingCash: string;
    /** The operating section by the indirect method, which must reach the same total. */
    indirect: {
      netIncome: string;
      depreciation: string;
      /** Change in each current asset other than cash, as its effect on cash. */
      currentAssets: Record<string, string>;
      /** Change in each current liability other than borrowing, as its effect on cash. */
      currentLiabilities: Record<string, string>;
      operating: string;
    };
    /** Investing and financing activities settled without cash, and the part settled without it. */
    nonCash: { date: string; memo: string; amount: string }[];
    /** Disclosed with the indirect method: the interest and the income taxes paid, as positive figures. */
    supplemental: { interestPaid: string; incomeTaxesPaid: string };
    /**
     * The operating section by the direct method: each class's cash and how
     * many entries are in it, in statement order, with cash paid to
     * suppliers and to employees as one class. `suppliers` and `employees`
     * are that class's two parts, as a statement that shows them apart has them.
     */
    direct: {
      classes: Record<string, { amount: string; entries: number }>;
      suppliers: { amount: string; entries: number };
      employees: { amount: string; entries: number };
    };
  };
  /** Depreciation schedules of the book's assets: the months of the book's period, and every year of each asset's life. */
  schedules?: ExpectedSchedule[];
  /** Loan schedules: every payment of each loan in the book. */
  loans?: ExpectedLoan[];
}

type Section = "operating" | "investing" | "financing";

/** Works out the figures with plain sums, independently of Entrypad. */
function expectedFor(b: Business): Expected {
  const debit = new Map<string, number>();
  const credit = new Map<string, number>();
  const name = (a: string) => ALIASES[a] ?? a;
  const post = (map: Map<string, number>, account: string, cents: number) => {
    const n = name(account);
    if (!ACCOUNTS[n]) throw new Error(`Unknown account in a sample: ${account}`);
    map.set(n, (map.get(n) ?? 0) + cents);
  };
  for (const [account, cents] of b.opening ?? []) {
    if (ACCOUNTS[name(account)]!.normal === "debit") post(debit, account, cents);
    else post(credit, account, cents);
  }
  for (const t of b.txns) {
    const dr = t.dr.reduce((s, [, c]) => s + c, 0);
    const cr = t.cr.reduce((s, [, c]) => s + c, 0);
    if (dr !== cr) throw new Error(`${b.name}, ${t.memo}: debits ${dr} don't equal credits ${cr}`);
    for (const [a, c] of t.dr) post(debit, a, c);
    for (const [a, c] of t.cr) post(credit, a, c);
  }

  const balances: Record<string, string> = {};
  const totals = { asset: 0, liability: 0, equity: 0, revenue: 0, expense: 0 };
  const byPlace = new Map<Place, number>();
  const rows: Expected["trialBalance"]["rows"] = {};
  let tbDebits = 0;
  let tbCredits = 0;
  for (const account of Object.keys(ACCOUNTS)) {
    if (!debit.has(account) && !credit.has(account)) continue;
    const { kind, normal, place } = ACCOUNTS[account]!;
    const net = (debit.get(account) ?? 0) - (credit.get(account) ?? 0);
    balances[account] = dollars(normal === "debit" ? net : -net);
    if (net > 0) {
      tbDebits += net;
      rows[account] = { debit: dollars(net) };
    } else if (net < 0) {
      tbCredits -= net;
      rows[account] = { credit: dollars(-net) };
    }
    // Debit-minus-credit for assets and expenses, credit-minus-debit for the rest.
    const signed = kind === "asset" || kind === "expense" ? net : -net;
    totals[kind] += signed;
    byPlace.set(place, (byPlace.get(place) ?? 0) + signed);
  }
  const netIncome = totals.revenue - totals.expense;
  const at = (place: Place) => byPlace.get(place) ?? 0;

  // The samples have no closing entries, so the statements read straight off the balances.
  const grossProfit = at("revenue") - at("cost-of-sales");
  const operatingIncome = grossProfit - at("operating-expense");
  const incomeBeforeTaxes = operatingIncome - at("other-expense");
  if (incomeBeforeTaxes - at("income-tax") !== netIncome) throw new Error(`${b.name}: the income statement doesn't reach net income`);
  const beginningRE = (b.opening ?? []).filter(([a]) => name(a) === "Retained Earnings").reduce((sum, [, c]) => sum + c, 0);
  // A dividend is declared with a debit to Dividends, or straight to Retained
  // Earnings; nothing else in the samples posts to Retained Earnings.
  if (b.txns.some((t) => t.cr.some(([a]) => name(a) === "Retained Earnings"))) throw new Error(`${b.name}: a credit to Retained Earnings isn't a dividend`);
  const toRetainedEarnings = b.txns.reduce((sum, t) => sum + t.dr.filter(([a]) => name(a) === "Retained Earnings").reduce((s, [, c]) => s + c, 0), 0);
  // Dividends carry a debit balance, so their credit-minus-debit total is negative.
  const dividends = -at("dividends") + toRetainedEarnings;
  const endingRE = beginningRE + netIncome - dividends;
  const currentAssets = at("cash") + at("current-asset");
  const totalAssets = currentAssets + at("fixed-asset");
  // A scheduled loan's principal due after the next 12 months comes out of borrowing and is long-term.
  const splits = (LOANS[b.slug] ?? []).map((l) => loanSplit(l, periodOf(b).end));
  const owed = splits.reduce((sum, s) => sum + s.owed, 0);
  if (splits.length && owed !== at("borrowing")) throw new Error(`${b.name}: Notes Payable doesn't hold exactly what the loans' schedules leave owing`);
  const longTermLiabilities = splits.reduce((sum, s) => sum + s.longTerm, 0);
  const currentLiabilities = at("current-liability") + at("borrowing") - longTermLiabilities;
  const totalLiabilities = currentLiabilities + longTermLiabilities;
  const totalEquity = at("stock") + endingRE;
  if (totalAssets !== totalLiabilities + totalEquity) throw new Error(`${b.name}: the balance sheet doesn't balance`);

  // Cash flow, direct method: each transaction's cash, in its activity.
  const flows: Record<Section, number> = { operating: 0, investing: 0, financing: 0 };
  for (const t of b.txns) {
    const cash = t.dr.filter(([a]) => name(a) === "Cash").reduce((sum, [, c]) => sum + c, 0) - t.cr.filter(([a]) => name(a) === "Cash").reduce((sum, [, c]) => sum + c, 0);
    if (typeof t.activity === "string") flows[t.activity] += cash;
    else {
      const split = Object.entries(t.activity) as [Section, number][];
      if (split.reduce((sum, [, c]) => sum + c, 0) !== cash) throw new Error(`${b.name}, ${t.memo}: the split doesn't add up to the cash`);
      for (const [section, c] of split) flows[section] += c;
    }
  }
  const beginningCash = (b.opening ?? []).filter(([a]) => name(a) === "Cash").reduce((sum, [, c]) => sum + c, 0);
  const netChange = flows.operating + flows.investing + flows.financing;

  // Direct method: each transaction's operating cash in the class written down with it.
  const byClass = new Map<DirectClass, { cents: number; entries: number }>();
  for (const t of b.txns) {
    const cash = t.dr.filter(([a]) => name(a) === "Cash").reduce((sum, [, c]) => sum + c, 0) - t.cr.filter(([a]) => name(a) === "Cash").reduce((sum, [, c]) => sum + c, 0);
    const operating = typeof t.activity === "string" ? (t.activity === "operating" ? cash : 0) : (t.activity.operating ?? 0);
    if (operating === 0) continue;
    if (!t.direct) throw new Error(`${b.name}, ${t.memo}: operating cash needs its direct method class`);
    const received = t.direct === "customers" || t.direct === "interest-and-dividends-received" || t.direct === "other-receipts";
    if (received !== operating > 0) throw new Error(`${b.name}, ${t.memo}: ${t.direct} doesn't fit cash ${operating > 0 ? "received" : "paid"}`);
    const at = byClass.get(t.direct) ?? { cents: 0, entries: 0 };
    byClass.set(t.direct, { cents: at.cents + operating, entries: at.entries + 1 });
  }
  const none = { cents: 0, entries: 0 };
  const suppliers = byClass.get("suppliers") ?? none;
  const employees = byClass.get("employees") ?? none;
  const combined = new Map<string, { cents: number; entries: number }>([...byClass].filter(([c]) => c !== "suppliers" && c !== "employees"));
  if (suppliers.entries + employees.entries) combined.set("suppliers-and-employees", { cents: suppliers.cents + employees.cents, entries: suppliers.entries + employees.entries });
  const directClasses = Object.fromEntries(DIRECT_ORDER.filter((c) => combined.has(c)).map((c) => [c, { amount: dollars(combined.get(c)!.cents), entries: combined.get(c)!.entries }]));
  if ([...combined.values()].reduce((sum, c) => sum + c.cents, 0) !== flows.operating) throw new Error(`${b.name}: the direct method's classes don't add up to the operating total`);
  const endingCash = beginningCash + netChange;
  if (endingCash !== at("cash")) throw new Error(`${b.name}: the cash flows don't reach the cash balance`);

  // Indirect method: net income, depreciation added back,
  // then the change in each working capital account from operating
  // transactions. A payable for equipment, or a dividend declared and paid,
  // belongs to investing or financing, so it isn't a working capital change.
  const change = new Map<string, number>();
  for (const t of b.txns) {
    const current = [...t.dr, ...t.cr].some(([a]) => ACCOUNTS[name(a)]!.place === "current-asset" || ACCOUNTS[name(a)]!.place === "current-liability");
    if (typeof t.activity !== "string" && current) throw new Error(`${b.name}, ${t.memo}: a split transaction can't post to working capital`);
    if (t.activity !== "operating") continue;
    for (const [a, c] of t.dr) change.set(name(a), (change.get(name(a)) ?? 0) + c);
    for (const [a, c] of t.cr) change.set(name(a), (change.get(name(a)) ?? 0) - c);
  }
  const depreciation = change.get("Depreciation Expense") ?? 0;
  const workingCapital = (place: Place) => {
    const out: Record<string, string> = {};
    let sum = 0;
    for (const account of Object.keys(ACCOUNTS)) {
      const debitIncrease = change.get(account) ?? 0;
      if (ACCOUNTS[account]!.place !== place || debitIncrease === 0) continue;
      // More assets or fewer liabilities means cash was used.
      out[account] = dollars(-debitIncrease);
      sum -= debitIncrease;
    }
    return { out, sum };
  };
  const ca = workingCapital("current-asset");
  const cl = workingCapital("current-liability");
  const indirectOperating = netIncome + depreciation + ca.sum + cl.sum;
  if (indirectOperating !== flows.operating) throw new Error(`${b.name}: the indirect method doesn't reach the direct method's operating total`);
  return {
    book: b.name,
    period: periodOf(b),
    entries: b.txns.length + (b.opening ? 1 : 0),
    balances,
    trialBalance: { debits: dollars(tbDebits), credits: dollars(tbCredits), rows },
    equation: {
      assets: dollars(totals.asset),
      liabilities: dollars(totals.liability),
      equity: dollars(totals.equity + netIncome),
      netIncome: dollars(netIncome),
    },
    incomeStatement: {
      revenue: dollars(at("revenue")),
      costOfSales: dollars(at("cost-of-sales")),
      grossProfit: dollars(grossProfit),
      operatingExpenses: dollars(at("operating-expense")),
      operatingIncome: dollars(operatingIncome),
      otherExpenses: dollars(at("other-expense")),
      incomeBeforeTaxes: dollars(incomeBeforeTaxes),
      incomeTaxes: dollars(at("income-tax")),
      netIncome: dollars(netIncome),
    },
    retainedEarnings: { beginning: dollars(beginningRE), netIncome: dollars(netIncome), dividends: dollars(dividends), ending: dollars(endingRE) },
    balanceSheet: {
      currentAssets: dollars(currentAssets),
      propertyPlantEquipment: dollars(at("fixed-asset")),
      totalAssets: dollars(totalAssets),
      currentLiabilities: dollars(currentLiabilities),
      longTermLiabilities: dollars(longTermLiabilities),
      totalLiabilities: dollars(totalLiabilities),
      contributedCapital: dollars(at("stock")),
      retainedEarnings: dollars(endingRE),
      totalEquity: dollars(totalEquity),
      totalLiabilitiesAndEquity: dollars(totalLiabilities + totalEquity),
    },
    cashFlow: {
      operating: dollars(flows.operating),
      investing: dollars(flows.investing),
      financing: dollars(flows.financing),
      netChange: dollars(netChange),
      beginningCash: dollars(beginningCash),
      endingCash: dollars(endingCash),
      indirect: {
        netIncome: dollars(netIncome),
        depreciation: dollars(depreciation),
        currentAssets: ca.out,
        currentLiabilities: cl.out,
        operating: dollars(indirectOperating),
      },
      nonCash: b.txns
        .filter((t) => t.noncash)
        .map((t) => ({ date: `${b.year}-${pad2(t.month ?? b.month)}-${pad2(t.day)}`, memo: t.memo, amount: dollars(t.noncash!) })),
      // The cash the transactions written down as interest paid and income taxes paid took out, as paid.
      supplemental: { interestPaid: dollars(-(byClass.get("interest-paid")?.cents ?? 0)), incomeTaxesPaid: dollars(-(byClass.get("income-taxes-paid")?.cents ?? 0)) },
      direct: {
        classes: directClasses,
        suppliers: { amount: dollars(suppliers.cents), entries: suppliers.entries },
        employees: { amount: dollars(employees.cents), entries: employees.entries },
      },
    },
  };
}

/**
 * Depreciable assets, one per book, each matching the depreciation entry the
 * book already has: the bakery's ovens (12,000 over five years, 200 a month),
 * the bike shop's workshop tools (6,000 over five years, in service since
 * March 2025, so the 1,200 opening balance is twelve months), and the
 * consultancy's laptops (4,800 over three years, 133.33 a month).
 */
interface AssetSpec {
  name: string;
  account: string;
  cost: number;
  salvage: number;
  lifeMonths: number;
  /** ISO date placed in service. */
  from: string;
}

const ASSETS: Record<string, AssetSpec[]> = {
  "sunrise-bakery": [{ name: "Ovens", account: "Equipment", cost: $(12_000), salvage: 0, lifeMonths: 60, from: "2026-01-03" }],
  "sunrise-bakery-2026": [
    { name: "Ovens", account: "Equipment", cost: $(12_000), salvage: 0, lifeMonths: 60, from: "2026-01-03" },
    { name: "Mixer", account: "Equipment", cost: $(3_600), salvage: 0, lifeMonths: 36, from: "2026-06-08" },
  ],
  "spoke-and-chain-bikes": [{ name: "Workshop tools", account: "Equipment", cost: $(6_000), salvage: 0, lifeMonths: 60, from: "2025-03-01" }],
  "northfield-advisory": [{ name: "Laptops", account: "Equipment", cost: $(4_800), salvage: 0, lifeMonths: 36, from: "2026-04-02" }],
};

function assetLines(b: Business): string[] {
  return (ASSETS[b.slug] ?? []).map(
    (a) =>
      `asset "${a.name}" account ${a.account} cost ${money(a.cost)} salvage ${money(a.salvage)} life ${a.lifeMonths / 12} years method straight-line from ${a.from}`,
  );
}

interface ExpectedRow {
  start: string;
  end: string;
  opening: string;
  depreciation: string;
  accumulated: string;
  closing: string;
}

interface ExpectedSchedule {
  asset: string;
  method: string;
  depreciable: string;
  /** The schedule's rows for the months of the book's period. */
  period: ExpectedRow[];
  /** One row for each fiscal year the asset's life touches; the first and last can be part years. */
  years: ExpectedRow[];
}

const lastDay = (year: number, month: number) => (month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : DAYS_IN[month - 1]!);

/**
 * Straight-line schedules worked out by hand, a fiscal year at a time. The
 * in-service month counts in full. The fiscal year starts in the month the
 * book's period starts in when the period is a whole number of years, and in
 * January otherwise, so here it is the calendar year. Each fiscal year takes
 * cost less salvage times its months over the life, rounded to the nearest
 * cent, and the last takes what is left. Within a year each month takes the
 * year's amount over its months rounded down to the cent, and the year's
 * last month takes what is left: 4,800 over three years from April is
 * 1,200.00 for April to December (133.33 a month, 133.36 in December).
 */
function schedulesFor(b: Business): { schedules?: ExpectedSchedule[] } {
  const assets = ASSETS[b.slug];
  if (!assets?.length) return {};
  const { start, end } = periodOf(b);
  const periodMonths = (+end.slice(0, 4) - +start.slice(0, 4)) * 12 + (+end.slice(5, 7) - +start.slice(5, 7)) + 1;
  const wholeYears = start.endsWith("-01") && periodMonths % 12 === 0 && +end.slice(8) === lastDay(+end.slice(0, 4), +end.slice(5, 7));
  const yearStart = wholeYears ? +start.slice(5, 7) : 1;
  const schedules = assets.map((a): ExpectedSchedule => {
    const base = a.cost - a.salvage;
    const firstYear = +a.from.slice(0, 4);
    const firstMonth = +a.from.slice(5, 7);
    // The months of the life, as calendar year and month, grouped into fiscal years.
    const fiscal: { year: number; month: number }[][] = [];
    for (let k = 0; k < a.lifeMonths; k++) {
      const index = firstMonth - 1 + k;
      const month = { year: firstYear + Math.floor(index / 12), month: (index % 12) + 1 };
      if (k === 0 || month.month === yearStart) fiscal.push([]);
      fiscal[fiscal.length - 1]!.push(month);
    }
    const months: { year: number; month: number; opening: number; depreciation: number; accumulated: number }[] = [];
    let accumulated = 0;
    fiscal.forEach((year, y) => {
      const amount = y === fiscal.length - 1 ? base - accumulated : Math.round((base * year.length) / a.lifeMonths);
      const each = Math.floor(amount / year.length);
      year.forEach((m, k) => {
        const depreciation = k === year.length - 1 ? amount - each * (year.length - 1) : each;
        const opening = a.cost - accumulated;
        accumulated += depreciation;
        months.push({ ...m, opening, depreciation, accumulated });
      });
    });
    const row = (group: typeof months): ExpectedRow => {
      const first = group[0]!;
      const last = group[group.length - 1]!;
      const depreciation = group.reduce((s, m) => s + m.depreciation, 0);
      return {
        start: `${first.year}-${pad2(first.month)}-01`,
        end: `${last.year}-${pad2(last.month)}-${pad2(lastDay(last.year, last.month))}`,
        opening: dollars(first.opening),
        depreciation: dollars(depreciation),
        accumulated: dollars(last.accumulated),
        closing: dollars(a.cost - last.accumulated),
      };
    };
    const years: ExpectedRow[] = [];
    let k = 0;
    for (const year of fiscal) {
      years.push(row(months.slice(k, k + year.length)));
      k += year.length;
    }
    return {
      asset: a.name,
      method: "straight-line",
      depreciable: dollars(base),
      period: months.filter((m) => m.year === b.year && m.month >= b.month && m.month <= (b.lastMonth ?? b.month)).map((m) => row([m])),
      years,
    };
  });
  return { schedules };
}

/**
 * Loans, worked out by hand. Only the full-year bakery has one: the 6,000
 * note it signed for the ovens on 3 January 2026, at 6% a year over three
 * years, repaid monthly from 3 February.
 */
interface LoanSpec {
  name: string;
  account: string;
  principal: number;
  /** The annual rate in whole percent. */
  percent: number;
  years: number;
  /** ISO date the loan is taken out. */
  from: string;
}

const LOANS: Record<string, LoanSpec[]> = {
  "sunrise-bakery-2026": [{ name: "Bank loan", account: "Notes Payable", principal: $(6_000), percent: 6, years: 3, from: "2026-01-03" }],
};

function loanLines(b: Business): string[] {
  return (LOANS[b.slug] ?? []).map(
    (l) => `loan "${l.name}" account ${l.account} principal ${money(l.principal)} rate ${l.percent}% term ${l.years} years payments monthly from ${l.from}`,
  );
}

interface LoanPayment {
  number: number;
  date: string;
  opening: number;
  payment: number;
  interest: number;
  principal: number;
  closing: number;
}

/**
 * A monthly loan's payments in integer cents. With a monthly rate of
 * p / 1200 = 1 / q (q = 1200 / p), the payment P / (1 - (1 + 1/q)^-n) / q
 * is P × (q + 1)^n / (q × ((q + 1)^n - q^n)), rounded half up once.
 * Each month's interest is the balance over q, rounded half up; the last
 * payment clears the balance. Payments fall on the same day of each month.
 */
function loanRows(l: LoanSpec): LoanPayment[] {
  if (1200 % l.percent !== 0) throw new Error("The generator's loans need a monthly rate of 1/q");
  const q = BigInt(1200 / l.percent);
  const n = l.years * 12;
  const half = (num: bigint, den: bigint) => Number((2n * num + den) / (2n * den));
  const grown = (q + 1n) ** BigInt(n);
  const payment = half(BigInt(l.principal) * grown, q * (grown - q ** BigInt(n)));
  const out: LoanPayment[] = [];
  let balance = l.principal;
  const [year, month, day] = l.from.split("-").map(Number) as [number, number, number];
  for (let k = 1; k <= n; k++) {
    const interest = half(BigInt(balance), q);
    const principal = k === n ? balance : payment - interest;
    const index = month - 1 + k;
    const y = year + Math.floor(index / 12);
    const m = (index % 12) + 1;
    out.push({
      number: k,
      date: `${y}-${pad2(m)}-${pad2(Math.min(day, lastDay(y, m)))}`,
      opening: balance,
      payment: principal + interest,
      interest,
      principal,
      closing: balance - principal,
    });
    balance -= principal;
  }
  return out;
}

interface ExpectedLoan {
  name: string;
  account: string;
  principal: string;
  rate: string;
  periods: number;
  /** The level payment; the last may differ by the rounding. */
  payment: string;
  totalInterest: string;
  /**
   * At the book's end: the principal still owed, the current portion (the
   * principal of the payments dated within the 12 months after it) and the
   * long-term portion (the rest).
   */
  atBookEnd: { date: string; balance: string; current: string; longTerm: string };
  rows: { number: number; date: string; opening: string; payment: string; interest: string; principal: string; closing: string }[];
}

/**
 * What a loan leaves owing at a date (the books' period ends, none of them
 * 29 February), and how much of it the payments dated within the next 12
 * months repay (the current portion) and how much is left after them.
 */
function loanSplit(l: LoanSpec, end: string): { owed: number; current: number; longTerm: number } {
  const rows = loanRows(l);
  const nextYearEnd = `${+end.slice(0, 4) + 1}${end.slice(4)}`;
  const owed = l.principal - rows.filter((r) => r.date <= end).reduce((s, r) => s + r.principal, 0);
  const current = rows.filter((r) => r.date > end && r.date <= nextYearEnd).reduce((s, r) => s + r.principal, 0);
  return { owed, current, longTerm: owed - current };
}

function loansFor(b: Business): { loans?: ExpectedLoan[] } {
  const specs = LOANS[b.slug];
  if (!specs?.length) return {};
  return {
    loans: specs.map((l) => {
      const rows = loanRows(l);
      const end = periodOf(b).end;
      const { owed, current } = loanSplit(l, end);
      return {
        name: l.name,
        account: l.account,
        principal: dollars(l.principal),
        rate: `${l.percent}%`,
        periods: rows.length,
        payment: dollars(rows[0]!.payment),
        totalInterest: dollars(rows.reduce((s, r) => s + r.interest, 0)),
        atBookEnd: { date: end, balance: dollars(owed), current: dollars(current), longTerm: dollars(owed - current) },
        rows: rows.map((r) => ({
          number: r.number,
          date: r.date,
          opening: dollars(r.opening),
          payment: dollars(r.payment),
          interest: dollars(r.interest),
          principal: dollars(r.principal),
          closing: dollars(r.closing),
        })),
      };
    }),
  };
}

export interface Sample {
  slug: string;
  text: string;
  expected: Expected;
}

export function samples(): Sample[] {
  return [bakery(), bikeShop(), consulting(), bakeryYear(), printShop()].map((b) => ({ slug: b.slug, text: writeShorthand(b), expected: { ...expectedFor(b), ...schedulesFor(b), ...loansFor(b) } }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = new URL(".", import.meta.url);
  for (const s of samples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.entries} entries`);
  }
  for (const s of projectSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.projects.length} projects`);
  }
  for (const s of leaseSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.leases.length} leases`);
  }
  // The intermediate pack's full year, worked out in copperline.ts.
  const year = copperlineSample();
  writeFileSync(new URL(`${year.slug}.entrypad`, dir), year.text);
  writeFileSync(new URL(`${year.slug}.expected.json`, dir), JSON.stringify(year.expected, null, 2) + "\n");
  console.log(`Wrote ${year.slug}: ${year.expected.entries} entries`);
  for (const s of cvpSamples()) {
    for (const f of s.files) writeFileSync(new URL(`${f.slug}.entrypad`, dir), f.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.cases.length} cost-volume-profit cases`);
  }
  for (const s of budgetSamples()) {
    writeFileSync(new URL(`${s.slug}.entrypad`, dir), s.text);
    writeFileSync(new URL(`${s.slug}.expected.json`, dir), JSON.stringify(s.expected, null, 2) + "\n");
    console.log(`Wrote ${s.slug}: ${s.expected.budgets.length} budgets`);
  }
  writeJobSamples(dir);
  writeVarianceSamples(dir);
}
