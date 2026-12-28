import { type ColourBlindness, type Rgb, simulateColourBlindness } from './colourVision';

const KINDS: ColourBlindness[] = ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'];

/** Rounds each channel, as a screen does. */
function rounded(colour: Rgb): number[] {
	return colour.map(Math.round);
}

describe('simulateColourBlindness', () => {
	test.each(KINDS)('leaves white, grey, and black as they are for %s', (kind) => {
		expect(rounded(simulateColourBlindness([255, 255, 255], kind))).toEqual([255, 255, 255]);
		expect(rounded(simulateColourBlindness([128, 128, 128], kind))).toEqual([128, 128, 128]);
		expect(rounded(simulateColourBlindness([0, 0, 0], kind))).toEqual([0, 0, 0]);
	});

	test.each<{ kind: ColourBlindness; seen: Rgb }>([
		{ kind: 'protanopia', seen: [109, 95, 0] },
		{ kind: 'deuteranopia', seen: [163, 144, 0] },
		{ kind: 'tritanopia', seen: [255, 0, 15] },
		{ kind: 'achromatopsia', seen: [127, 127, 127] },
	])('shows pure red as $seen for $kind', ({ kind, seen }) => {
		expect(rounded(simulateColourBlindness([255, 0, 0], kind))).toEqual(seen);
	});
});
