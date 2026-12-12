import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureSvgIntrinsicSize } from './svgFonts.ts';

test('ensureSvgIntrinsicSize injects numeric width and height from viewBox when missing', () => {
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 190" font-family="AnthropicSansText"><rect width="360" height="190"/></svg>';
  const out = ensureSvgIntrinsicSize(raw);
  assert.match(out, /<svg\b[^>]*\bwidth="360"/);
  assert.match(out, /<svg\b[^>]*\bheight="190"/);
});

test('ensureSvgIntrinsicSize replaces percentage width/height with viewBox dimensions', () => {
  const raw = '<svg viewBox="0 0 420 240" width="100%" height="100%"><circle cx="50" cy="50" r="20"/></svg>';
  const out = ensureSvgIntrinsicSize(raw);
  assert.match(out, /<svg\b[^>]*\bwidth="420"/);
  assert.match(out, /<svg\b[^>]*\bheight="240"/);
});

test('ensureSvgIntrinsicSize preserves explicit numeric width and height', () => {
  const raw = '<svg viewBox="0 0 360 190" width="540" height="285"><rect width="360" height="190"/></svg>';
  const out = ensureSvgIntrinsicSize(raw);
  assert.equal(out, raw);
});

test('ensureSvgIntrinsicSize leaves SVGs without a valid viewBox untouched', () => {
  const raw = '<svg><rect width="10" height="10"/></svg>';
  assert.equal(ensureSvgIntrinsicSize(raw), raw);
});
