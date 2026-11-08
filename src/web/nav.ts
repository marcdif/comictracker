export interface NavItem {
  key: string;
  href: string;
  label: string;
  /** Pins the link to the bottom of the sidebar via margin-top: auto. */
  bottom?: boolean;
}

// Single source of truth for the sidebar — add a tab here and every page
// picks it up, instead of hand-editing the nav markup in every HTML file.
export const NAV_ITEMS: NavItem[] = [
  { key: "inventory", href: "/inventory", label: "Inventory" },
  { key: "sell", href: "/sell", label: "Sell" },
  { key: "listings", href: "/listings", label: "Listings" },
  { key: "pick-list", href: "/listings/pick-list", label: "Pick list" },
  { key: "settings", href: "/settings", label: "Settings", bottom: true },
];

export function renderSidebar(activeKey: string): string {
  const links = NAV_ITEMS.map((item) => {
    const classes = ["sidebar-link"];
    if (item.bottom) classes.push("sidebar-link-bottom");
    if (item.key === activeKey) classes.push("active");
    return `      <a class="${classes.join(" ")}" href="${item.href}">${item.label}</a>`;
  }).join("\n");

  return [
    '    <button class="hamburger" id="hamburgerBtn" aria-label="Toggle menu">&#9776;</button>',
    '    <div class="sidebar-overlay" id="sidebarOverlay"></div>',
    '    <nav class="sidebar" id="sidebar">',
    '      <a class="sidebar-header" href="/inventory">ComicTracker</a>',
    links,
    "    </nav>",
  ].join("\n");
}
