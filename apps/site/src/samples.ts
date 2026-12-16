/**
 * Sample texts shared by the public pages. The finance reference's project:
 * one outlay, then four years of savings, with its NPV and IRR. The book
 * line only names the file, so the editor has a heading for it.
 */
export const SECOND_OVEN = `book "Second oven"

project "Second oven" rate 9%
  2026  -48,000
  2027   14,000
  2028   16,000
  2029   18,000
  2030   12,000
show npv
`;

/**
 * The managerial reference's first cost-volume-profit block, as written in
 * examples/cvp.entrypad: one product, with an after-tax target profit and a
 * sales level for the margin of safety and operating leverage.
 */
export const RIDGELINE = `book "Ridgeline Snowshoes"

cvp "Ridgeline Snowshoes"
  price 120
  variable-cost 78
  fixed-costs 210,000
  sales 7,000 units
  target-profit 45,000 after-tax
  tax 25%
  capacity 9,000 units
show cvp
`;

/**
 * The managerial reference's master budget by quarter and its flexible
 * budget with a performance report, as written in examples/budgets.entrypad.
 */
export const HILLTOP = `book "Hilltop Trainers"

budget "Hilltop Trainers 2027" 2027 by quarter
  sales 1,000 1,200 1,800 1,400 next 1,100
  price 80
  finished-goods ending 20% of next sales opening 200
  material "Steel" 4 lb per unit at 2.50 ending 10% of next needs opening 440 closing 460
  labor 0.5 hours per unit at 24
  overhead 6 per labor-hour fixed 15,000 depreciation 4,000
  selling 3 per unit fixed 12,000 depreciation 1,000
  collections 60% 40%
  purchases-paid 50% 50%
  opening cash 20,000 receivables 30,000 payables 6,000 equipment 150,000
  minimum-cash 15,000
  borrow 12% multiple 1,000
  capex 0 70,000 0 0
  dividends 0 0 0 10,000
  tax 25%
show budget

flexible-budget "Hilltop assembly, March 2027"
  levels 9,000 10,000 11,000
  revenue 70 per unit
  cost "Direct materials" 18 per unit
  cost "Direct labor" 12 per unit
  cost "Variable overhead" 4.50 per unit
  cost "Selling, variable" 2.50 per unit
  cost "Fixed overhead" fixed 60,000
  cost "Fixed selling and administrative" fixed 40,000
  planned 10,000
  actual 10,400 revenue 724,880
  actual "Direct materials" 189,000
  actual "Direct labor" 123,500
  actual "Variable overhead" 47,900
  actual "Selling, variable" 25,400
  actual "Fixed overhead" 61,000
  actual "Fixed selling and administrative" 39,500
show flexible-budget
`;

/**
 * The managerial reference's first standard cost block, as written in
 * examples/variances.entrypad: every variance, with four-way overhead.
 */
export const SUMMIT = `book "Summit Trail Packs"

standard-cost "Summit Trail Packs, May 2027" output 9,500
  materials "Nylon" 2.5 yards at 6.40
  labor "Sewing" 1.2 hours at 22
  variable-overhead 5 per labor-hour
  fixed-overhead 60,000 over 12,000 labor-hours
  actual materials "Nylon" bought 25,000 for 158,750 used 24,100
  actual labor "Sewing" 11,600 hours for 257,520
  actual variable-overhead 59,740
  actual fixed-overhead 61,200
show variances
`;
