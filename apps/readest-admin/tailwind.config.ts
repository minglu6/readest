/**
 * Tailwind config for `@readest/readest-admin`.
 *
 * All tokens below mirror `.trellis/spec/readest-admin/frontend/tokens.md`
 * — that file is the single source of truth (SGTP UI Design Spec v3.3 §3).
 * Keep this file in lockstep with it; any hex change MUST update both.
 *
 * Token-name conventions:
 *
 * - Colors use the kebab-case keys from SGTP §3.1 (e.g. `text-primary`,
 *   `table-head-background`). Tailwind composes them as `bg-text-primary`,
 *   `text-table-head-background`, etc. — that's intentional so consumers
 *   read the same token names everywhere.
 * - Filled-primary button hover / active / disabled fills are exposed as
 *   `primary-hover` / `primary-active` / `primary-disabled` (SGTP §7.4)
 *   so admin UI code can read e.g. `hover:bg-primary-hover`.
 * - Typography keys are the SGTP scale names (`heading-1`, `body-sm`,
 *   `caption`, etc.); they bundle font-size + line-height + weight per
 *   §3.2.
 * - Spacing is the 8pt grid (1 → 8px, 2 → 16px, 3 → 24px, ...). The
 *   project base config still ships the default Tailwind spacing scale
 *   for utility classes like `gap-2 (== 8px)`; we extend rather than
 *   override so consumers can use both worlds.
 */
import type { Config } from 'tailwindcss';

const config = {
  content: [
    './src/app/**/*.{ts,tsx}',
    './src/components/**/*.{ts,tsx}',
    './src/pages/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Brand colors — SGTP §3.1 brand
        primary: '#FF9233',
        'primary-light': '#FFF7F0',
        'primary-dark': '#F27300',
        // Filled-primary button state extensions — SGTP §7.4
        'primary-hover': '#FFA859',
        'primary-active': '#FF891F',
        'primary-disabled': '#FFDDBF',

        // Neutral colors — SGTP §3.1 neutral
        'text-primary': '#383F4C',
        'text-secondary': '#6B6B6B',
        'text-disabled': '#757E8A',
        'text-disabled-light': '#C4CBD4',
        'text-tip': '#A0AEC0',
        background: '#F2F4F8',
        surface: '#FFFFFF',
        border: '#E1E1EA',
        'border-light': '#F1F1F1',
        'border-dark': '#C3C3D5',
        'table-head-background': '#F2F3F7',
        divider: '#F2F2F0',

        // Functional colors — SGTP §3.1 functional
        success: '#47B881',
        default: '#999999',
        warning: '#FFAD0D',
        error: '#F64C4C',
        processing: '#2F54EB',
      },
      fontSize: {
        // SGTP §3.2 type scale — [size, { lineHeight, fontWeight }]
        'heading-1': ['30px', { lineHeight: '1.2', fontWeight: '700' }],
        'heading-2': ['24px', { lineHeight: '1.3', fontWeight: '700' }],
        'heading-3': ['20px', { lineHeight: '1.35', fontWeight: '600' }],
        'heading-4': ['16px', { lineHeight: '1.4', fontWeight: '600' }],
        body: ['15px', { lineHeight: '1.6', fontWeight: '400' }],
        'body-sm': ['14px', { lineHeight: '1.6', fontWeight: '400' }],
        caption: ['12px', { lineHeight: '1.5', fontWeight: '400' }],
      },
      spacing: {
        // SGTP §3.3 8pt grid — `1 == 8px`, `2 == 16px`, ...
        // We extend (not replace) Tailwind's default `0.5 == 2px`, `1 == 4px`
        // scale; below, the raw integers are explicit aliases that mirror
        // SGTP's "page-level padding 24px == 3", "card inner padding 24px",
        // etc. Tailwind's `p-2 (8px) / p-4 (16px) / p-6 (24px)` are still
        // available via the default scale.
        'page-x': '24px',
        section: '16px',
        card: '24px',
        'field-y': '16px',
        'label-gap': '8px',
        'icon-gap': '8px',
      },
      borderRadius: {
        // SGTP §3.4 — allowed values only.
        sm: '4px',
        md: '6px',
        lg: '8px',
      },
    },
  },
  plugins: [],
} satisfies Config;

export default config;
