import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LUSH_GREEN_PALETTE,
  LUSH_GREEN_SEED,
  generateM3DarkPaletteFromHex,
  hslToHex,
  parseColorToRgb,
  rgbToHex,
  rgbToHsl,
} from './m3Theme';

test('parseColorToRgb and rgbToHex parse hex and rgb/rgba strings accurately', () => {
  assert.deepEqual(parseColorToRgb('#2ea363'), { r: 46, g: 163, b: 99 });
  assert.deepEqual(parseColorToRgb('#0f8'), { r: 0, g: 255, b: 136 });
  assert.deepEqual(parseColorToRgb('rgb(46, 163, 99)'), {
    r: 46,
    g: 163,
    b: 99,
  });
  assert.equal(parseColorToRgb('not-a-color'), null);
  assert.equal(rgbToHex({ r: 46, g: 163, b: 99 }), '#2EA363');
});

test('rgbToHsl and hslToHex round-trip saturated colors cleanly', () => {
  const hsl = rgbToHsl({ r: 46, g: 163, b: 99 });
  assert.ok(hsl.h >= 145 && hsl.h <= 150);
  assert.ok(hsl.s >= 50);
  const hex = hslToHex(hsl.h, hsl.s, hsl.l);
  assert.match(hex, /^#[0-9A-F]{6}$/);
});

test('generateM3DarkPaletteFromHex returns Lush Green default and derives tonal dark palettes for custom seeds', () => {
  const defaultPalette = generateM3DarkPaletteFromHex(LUSH_GREEN_SEED);
  assert.deepEqual(defaultPalette, LUSH_GREEN_PALETTE);
  assert.equal(defaultPalette.surface, '#0D1510');
  assert.equal(defaultPalette.primary, '#86DA9B');

  const fallbackPalette = generateM3DarkPaletteFromHex('invalid');
  assert.deepEqual(fallbackPalette, LUSH_GREEN_PALETTE);

  const tealPalette = generateM3DarkPaletteFromHex('#1F9E89');
  assert.equal(tealPalette.seed, '#1F9E89');
  assert.match(tealPalette.surface, /^#[0-9A-F]{6}$/);
  assert.match(tealPalette.primary, /^#[0-9A-F]{6}$/);
  assert.notEqual(tealPalette.primary, LUSH_GREEN_PALETTE.primary);
});
