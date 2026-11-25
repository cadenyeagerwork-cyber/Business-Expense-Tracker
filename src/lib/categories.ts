/**
 * U.S. tax-oriented bookkeeping categories, informed by IRS Schedule C line items.
 * Seeded into every new business on creation. Businesses may add their own
 * custom categories on top of this list (isSystem: false).
 */
export const DEFAULT_CATEGORIES: Array<{
  key: string;
  name: string;
  cpaAttentionFlag?: boolean;
}> = [
  { key: "advertising", name: "Advertising" },
  { key: "vehicle_expenses", name: "Vehicle Expenses", cpaAttentionFlag: true },
  { key: "contract_labor", name: "Contract Labor" },
  { key: "insurance", name: "Insurance" },
  { key: "legal_professional", name: "Legal & Professional Services" },
  { key: "office_expenses", name: "Office Expenses" },
  { key: "rent", name: "Rent" },
  { key: "repairs_maintenance", name: "Repairs & Maintenance" },
  { key: "supplies", name: "Supplies" },
  { key: "taxes_licenses", name: "Taxes & Licenses" },
  { key: "travel", name: "Travel" },
  { key: "meals", name: "Meals", cpaAttentionFlag: true },
  { key: "utilities", name: "Utilities" },
  { key: "wages", name: "Wages" },
  { key: "software_subscriptions", name: "Software & Subscriptions" },
  { key: "payment_processing_fees", name: "Payment Processing Fees" },
  { key: "inventory_cogs", name: "Inventory & Cost of Goods Sold", cpaAttentionFlag: true },
  { key: "equipment_fixed_assets", name: "Equipment & Fixed Assets", cpaAttentionFlag: true },
  { key: "uncategorized", name: "Uncategorized" },
];

export const UNCATEGORIZED_KEY = "uncategorized";
