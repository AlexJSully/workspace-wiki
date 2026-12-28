/** A colour as sRGB red, green, and blue channels from 0 to 255. */
export type Rgb = [number, number, number];

/** A kind of colour blindness, named as the browser's own emulation names it. */
export type ColourBlindness = 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';

/**
 * How each kind of colour blindness mixes linear red, green, and blue, one row for each channel seen.
 *
 * @see https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html The first three, at severity 1.0
 * @see https://www.w3.org/TR/WCAG22/#dfn-relative-luminance The luminance weights achromatopsia sees alone
 */
const MATRICES: Record<ColourBlindness, Rgb[]> = {
	protanopia: [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998],
	],
	deuteranopia: [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881],
	],
	tritanopia: [
		[1.255528, -0.076749, -0.178779],
		[-0.078411, 0.930809, 0.147602],
		[0.004733, 0.691367, 0.3039],
	],
	achromatopsia: [
		[0.2126, 0.7152, 0.0722],
		[0.2126, 0.7152, 0.0722],
		[0.2126, 0.7152, 0.0722],
	],
};

/** Converts an sRGB channel from 0 to 255 to linear light from 0 to 1. */
function toLinear(channel: number): number {
	const value = channel / 255;

	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Converts linear light to an sRGB channel, holding light outside 0 to 1 at the nearer end. */
function toSrgb(light: number): number {
	const value = Math.min(1, Math.max(0, light));

	return 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
}

/**
 * Returns a colour as a reader with one kind of colour blindness sees it.
 *
 * @param colour The colour drawn
 * @param kind The kind of colour blindness
 */
export function simulateColourBlindness(colour: Rgb, kind: ColourBlindness): Rgb {
	const [red, green, blue] = colour.map(toLinear);

	return MATRICES[kind].map((row) => toSrgb(row[0] * red + row[1] * green + row[2] * blue)) as Rgb;
}
