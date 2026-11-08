export interface User {
  id: number;
  username: string;
  password_hash: string;
  is_admin: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

/** One inventory line: every copy of a single issue of a series (they all share one box). */
export interface InventoryEntry {
  series_id: number;
  publisher: string;
  series: string;
  issue: number;
  box: string;
  copies: number;
}

export interface Series {
  id: number;
  title: string;
  publisher: string;
}

export type SaleTier = "key" | "run" | "bulk";

/** An inventory entry plus how it's being sold (the Sell page's rows). */
export interface SellEntry extends InventoryEntry {
  /** Copies already in a draft or listed listing. */
  listed: number;
  listing_ids: number[];
  tier: SaleTier | null;
  /** Estimated value of one copy. */
  est_low: number | null;
  est_high: number | null;
  note: string | null;
}

export type ListingKind = "single" | "lot" | "bulk";
export type ListingStatus = "draft" | "listed" | "sold" | "withdrawn";

export interface Listing {
  id: number;
  title: string;
  kind: ListingKind;
  channel: string | null;
  status: ListingStatus;
  asking_price: number | null;
  sold_price: number | null;
  fees: number | null;
  shipping_cost: number | null;
  /** YYYY-MM-DD */
  listed_at: string | null;
  sold_at: string | null;
  notes: string | null;
  created_at: Date;
  /** Number of copies in the listing. */
  items: number;
  /** Copies no longer in the inventory (meaningful only before the sale). */
  missing: number;
  /** Summed per-copy estimates of the listing's copies. */
  est_low: number | null;
  est_high: number | null;
}

/** One copy in a listing. `book_id`/`series_id` are null once it has left the inventory. */
export interface ListingItem {
  id: number;
  book_id: number | null;
  series_id: number | null;
  publisher: string;
  series: string;
  issue: number;
  box: string;
  est_low: number | null;
  est_high: number | null;
}

export interface ListingDetail extends Listing {
  item_list: ListingItem[];
}

/** A copy to pull for a draft or listed listing. */
export interface PickListItem {
  item_id: number;
  listing_id: number;
  listing_title: string;
  status: ListingStatus;
  box: string;
  publisher: string;
  series: string;
  issue: number;
}
