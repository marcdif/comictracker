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
