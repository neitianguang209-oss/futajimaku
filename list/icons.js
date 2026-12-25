// 線の絵(絵文字は使わない)。色はまわりの文字色
import { html } from './core.js';

const P = {
  film: 'M4 5h16v14H4zM4 9h16M8 5v14M16 5v14',
  check: 'M4 4h16v16H4zM8 12.5l3 3 5.5-6.5',
  gear: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  reload: 'M19 12a7 7 0 1 1-2.1-5M17 3v4.5h-4.5',
  filter: 'M4 6h16M7 12h10M10 18h4',
  pin: 'M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v6',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  book: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13',
  right: 'M9 5l7 7-7 7',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5L20 20',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20.5h4',
  photo: 'M4 7h4l1.5-2h5L16 7h4v12H4zM12 9.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
  play: 'M8 5.5v13l10.5-6.5z',
  flag: 'M7 4h10v16l-5-4-5 4z',
  done: 'M5 12.5l4.5 4.5L19 7.5',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  cart:'M3 4h2.5l2.2 11h10.6l2-8H7M9.5 19.5a1 1 0 1 0 0 .1M17 19.5a1 1 0 1 0 0 .1',
};

export const Icon = ({ name, size = 22 }) => html`<svg class="ic" width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[name]} /></svg>`;
