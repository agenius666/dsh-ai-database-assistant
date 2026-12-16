/**
 * Design-system contract for the whole plugin UI.
 *
 * The visual layer is one token system: type scale, semantic text/surface/
 * border tokens, state colours, elevation, spacing and radius. Components may
 * not introduce raw font sizes or colours; light/dark comes from the DSH alias
 * variables through the token layer.
 *
 * @module test/ui-design-system.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'node:test';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'client.js'), 'utf8');
const cssStart = source.indexOf('const CSS = `');
const cssEnd = source.indexOf('`;', cssStart);
assert.ok(cssStart !== -1 && cssEnd > cssStart, 'CSS block not found');
const css = source.slice(cssStart + 'const CSS = `'.length, cssEnd);
const tokenStart = css.indexOf('/* Design tokens');
assert.ok(tokenStart > 0, 'design token block not found');
const componentCss = css.slice(0, tokenStart);
const tokenCss = css.slice(tokenStart);

const REQUIRED_TOKENS = [
  '--ita-font-display', '--ita-font-title', '--ita-font-ctl', '--ita-font-body',
  '--ita-font-small', '--ita-font-caption', '--ita-font-micro', '--ita-font-icon',
  '--ita-text-primary', '--ita-text-secondary', '--ita-text-tertiary', '--ita-text-inverse',
  '--ita-surface-base', '--ita-surface-layer', '--ita-surface-muted', '--ita-surface-overlay',
  '--ita-surface-input', '--ita-surface-hover',
  '--ita-border-subtle', '--ita-border-default', '--ita-border-strong', '--ita-border-strongest',
  '--ita-border-control', '--ita-color-focus', '--ita-state-success', '--ita-state-warn', '--ita-state-error',
  '--ita-shadow-soft', '--ita-shadow-popover', '--ita-shadow-strong', '--ita-scrim',
  '--ita-space-1', '--ita-space-4', '--ita-space-5', '--ita-radius-md', '--ita-radius-xl', '--ita-radius-pill',
  '--ita-ctl-h-sm', '--ita-ctl-h-md', '--ita-ctl-h-lg', '--ita-checkbox-size',
  '--ita-page-max', '--ita-card-pad', '--ita-card-gap', '--ita-ctl-pad-x', '--ita-btn-h-md',
  '--ita-table-cell-pad-y', '--ita-icon-md', '--ita-tile-md', '--ita-tooltip-max', '--ita-modal-max',
  '--ita-lh-body', '--ita-lh-button', '--ita-weight-semibold', '--ita-border-hairline',
];

describe('plugin design system', () => {
  it('defines the shared token layer for the page, form and modal', () => {
    assert.match(tokenCss, /\.ita-page, \.ita-db-form, \.ita-modal \{/);
    for (const token of REQUIRED_TOKENS) {
      assert.match(tokenCss, new RegExp(`${token.replace(/[-]/g, '\\-')}\\s*:`), `${token} is defined`);
    }
    assert.match(tokenCss, /--ita-font-ctl: 13px;/);
    assert.match(tokenCss, /--ita-text-tertiary: color-mix\(/);
  });

  it('keeps every control and text size on the type scale', () => {
    const numeric = [...componentCss.matchAll(/font-size:\s*([^;]+);/g)].map((match) => match[1].trim());
    assert.ok(numeric.length > 0);
    for (const value of numeric) {
      assert.match(value, /^var\(--ita-(font-(display|title|ctl|body|small|caption|micro|icon)|label-font|btn-font|ctl-font)\)$/u, value);
    }
    assert.doesNotMatch(source, /fontSize:\s*\d+/u, 'inline styles must use a type token');
  });

  it('keeps every component colour/border/surface on a semantic token', () => {
    assert.doesNotMatch(componentCss, /var\(--dsw-alias-/u);
    assert.doesNotMatch(componentCss, /#[0-9a-fA-F]{3,8}\b/u);
    assert.doesNotMatch(componentCss, /\brgba?\(/u);
    assert.doesNotMatch(componentCss, /\bhsla?\(/u);
    const radii = [...componentCss.matchAll(/border-radius:\s*([^;]+);/g)].map((match) => match[1].trim());
    for (const value of radii) {
      assert.ok(value === '50%' || value === '0' || value === 'inherit' || /^var\(--ita-(radius|ctl-radius)[a-z0-9-]*\)$/u.test(value), value);
    }
  });

  it('keeps line heights and weights on the type tokens', () => {
    for (const match of componentCss.matchAll(/line-height:\s*([^;]+);/g)) {
      const value = match[1].trim();
      assert.ok(value === '1' || value === 'inherit' || value === 'normal' || /^var\(--ita-lh-[a-z0-9-]+\)$/u.test(value), value);
    }
    for (const match of componentCss.matchAll(/font-weight:\s*([^;]+);/g)) {
      const value = match[1].trim();
      assert.match(value, /^var\(--ita-weight-[a-z]+\)$/u);
    }
  });

  it('keeps every layout value on the spacing and control size scale', () => {
    // Raw spacing and explicit box sizes are forbidden in component rules; the
    // token block is the only place where a pixel value may appear.
    assert.doesNotMatch(componentCss, /(?:^|[;{]\s*)(?:padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|gap):\s*[^;]*\d+px/mu);
    assert.doesNotMatch(componentCss, /(?:^|[;{]\s*)(?:width|height|min-width|max-width|min-height|max-height):\s*[^;]*\d+px/mu);
    assert.doesNotMatch(source, /style:\s*\{[^}]*(?:gap|margin(?:Top|Bottom|Left|Right)?|padding(?:Top|Bottom|Left|Right)?):\s*['"]\d+px/u);
    assert.match(componentCss, /\.ita-phase \{ display: flex; flex-direction: column; gap: var\(--ita-space-4\); \}/u);
    assert.match(componentCss, /\.ita-card \{ position: relative; display: flex; flex-direction: column; gap: var\(--ita-card-gap\); padding: var\(--ita-card-pad\);/u);
    assert.match(componentCss, /\.ita-wrap \{ width: 100%; max-width: var\(--ita-page-max\)/u);
    assert.match(componentCss, /height: var\(--ita-ctl-h-md\);/u);
    assert.match(componentCss, /min-height: var\(--ita-btn-h-md\);/u);
    assert.match(componentCss, /\.ita-help-btn::after/u);
  });

  it('resolves every token reference and keeps form tokens derived from the scale', () => {
    const used = new Set([...css.matchAll(/var\((--ita-[a-z0-9-]+)/g)].map((match) => match[1]));
    const defined = new Set([...css.matchAll(/(--ita-[a-z0-9-]+)\s*:/g)].map((match) => match[1]));
    assert.deepEqual([...used].filter((token) => !defined.has(token)), []);
    for (const [token, value] of Object.entries({
      '--ita-ctl-h': 'var(--ita-ctl-h-lg)',
      '--ita-ctl-radius': 'var(--ita-radius-md)',
      '--ita-ctl-font': 'var(--ita-font-ctl)',
      '--ita-label-font': 'var(--ita-font-body)',
      '--ita-btn-font': 'var(--ita-font-body)',
      '--ita-label-gap': 'var(--ita-space-2)',
      '--ita-row-gap': 'var(--ita-space-4)',
      '--ita-col-gap': 'var(--ita-space-5)',
      '--ita-sec-gap': 'var(--ita-space-4)',
    })) {
      assert.match(componentCss, new RegExp(`${token.replace(/[-]/g, '\\-')}: ${value.replace(/[()]/g, '\\$&')};`), token);
    }
  });
});
