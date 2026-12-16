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
