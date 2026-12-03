// Authored 1.75px stroke SVG icons (consistent stroke weight, round caps/joins, zero emoji)

const SVG_BASE =
  'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export const ICONS = {
  convert: `<svg width="20" height="20" viewBox="0 0 24 24" ${SVG_BASE}><path d="M4 7h11"/><path d="M12 4l3 3-3 3"/><path d="M20 17H9"/><path d="M12 14l-3 3 3 3"/></svg>`,
  prompt: `<svg width="20" height="20" viewBox="0 0 24 24" ${SVG_BASE}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>`,
  vault: `<svg width="20" height="20" viewBox="0 0 24 24" ${SVG_BASE}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M9 15h6"/></svg>`,
  clipboard: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`,
  copy: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  check: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><polyline points="20 6 9 17 4 12"/></svg>`,
  shieldOk: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`,
  alertWarn: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  alertDanger: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  download: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  upload: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
  bookmark: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
  image: `<svg width="18" height="18" viewBox="0 0 24 24" ${SVG_BASE}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
  chevron: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><polyline points="6 9 12 15 18 9"/></svg>`,
  trash: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`,
  sparkleProtect: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  search: `<svg width="16" height="16" viewBox="0 0 24 24" ${SVG_BASE}><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
} as const;
