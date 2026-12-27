// Generated from spec/recipe.graphql. Do not edit; run `bun run contracts:generate`.
import { z as $z } from "zod";
const $ownFields = (value: unknown): unknown => typeof value === "object" && value !== null && !globalThis.Array.isArray(value) ? new globalThis.Proxy(globalThis.Object.create(null), {
	get: (_target, key) => globalThis.Object.hasOwn(value, key) ? globalThis.Reflect.get(value, key) : undefined,
	has: (_target, key) => globalThis.Object.hasOwn(value, key),
	ownKeys: () => globalThis.Object.getOwnPropertyNames(value),
	getOwnPropertyDescriptor: (_target, key) => globalThis.Object.hasOwn(value, key) ? {
		configurable: true,
		enumerable: true
	} : undefined
}) : value;
const $contract = $z.preprocess($ownFields, $z.strictObject({
	["id"]: $z.string().regex(globalThis.RegExp("^[A-Za-z0-9-]{1,64}$", "u")).describe("Leave it out for a new recipe. With the id of a saved recipe, or of a preview, it replaces that one.").optional(),
	["name"]: $z.string().regex(globalThis.RegExp("^(?=.*\\S).{1,40}$", "u")).describe("Short, as a person would call it. At most 40 characters."),
	["detail"]: $z.string().regex(globalThis.RegExp("^.{0,120}$", "u")).describe("One sentence about how it looks. At most 120 characters.").optional(),
	["base"]: $z.preprocess($ownFields, $z.strictObject({
		["r"]: $z.number().min(0).max(1),
		["g"]: $z.number().min(0).max(1),
		["b"]: $z.number().min(0).max(1),
		["level"]: $z.number().min(0).max(1).describe("How bright the base is")
	})).describe("The light under the layers. It never moves."),
	["layers"]: $z.array($z.preprocess($ownFields, $z.discriminatedUnion("kind", [
		$z.strictObject({
			["kind"]: $z.literal("drift"),
			["colors"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["r"]: $z.number().min(0).max(1),
				["g"]: $z.number().min(0).max(1),
				["b"]: $z.number().min(0).max(1)
			})).describe("Linear light from 0 to 1. The largest of the three is the brightness.")).min(2).max(4).describe("The light passes through these in turn, then back to the first. Black gives dark gaps."),
			["angleDeg"]: $z.number().min(-360).max(360).describe("Where it moves to: 0 is right, 90 is the front of the room, 180 is left, and 270 is the back"),
			["wavelength"]: $z.number().min(.5).max(6).describe("The distance over which all the colors pass once. 2 is as wide as the room."),
			["speed"]: $z.number().min(.05).max(1.5).describe("How far it moves in a second. The room is 2 across. 0.1 is slow, and 0.5 crosses the room in four seconds."),
			["weight"]: $z.number().min(0).max(1).describe("How much of this layer is added to the light")
		}).describe("Bands of color that cross the room"),
		$z.strictObject({
			["kind"]: $z.literal("radial"),
			["colors"]: $z.array($z.preprocess($ownFields, $z.strictObject({
				["r"]: $z.number().min(0).max(1),
				["g"]: $z.number().min(0).max(1),
				["b"]: $z.number().min(0).max(1)
			})).describe("Linear light from 0 to 1. The largest of the three is the brightness.")).min(2).max(4).describe("The light passes through these in turn, then back to the first. Black gives dark gaps."),
			["center"]: $z.preprocess($ownFields, $z.strictObject({
				["x"]: $z.number().min(-1).max(1),
				["y"]: $z.number().min(-1).max(1)
			})).describe("A place in the room. x goes from -1 at the left to 1 at the right, and y from -1 at the back to 1 at the front."),
			["speed"]: $z.number().min(.05).max(1.5).describe("How far a ring grows in a second. The room is 2 across. 0.1 is slow, and 0.5 crosses the room in four seconds."),
			["weight"]: $z.number().min(0).max(1).describe("How much of this layer is added to the light")
		}).describe("Rings of color that grow from a center"),
		$z.strictObject({
			["kind"]: $z.literal("embers"),
			["color"]: $z.preprocess($ownFields, $z.strictObject({
				["r"]: $z.number().min(0).max(1),
				["g"]: $z.number().min(0).max(1),
				["b"]: $z.number().min(0).max(1)
			})).describe("Linear light from 0 to 1. The largest of the three is the brightness."),
			["angleDeg"]: $z.number().min(-360).max(360).describe("Where they drift to: 0 is right, 90 is the front of the room, 180 is left, and 270 is the back"),
			["rate"]: $z.number().min(.1).max(1.5).describe("How many are born in a second"),
			["size"]: $z.number().min(.15).max(1).describe("How far one ember's light reaches. The room is 2 across."),
			["weight"]: $z.number().min(0).max(1).describe("How much of this layer is added to the light")
		}).describe("Soft spots that glow for four seconds, drift a little, and go out"),
		$z.strictObject({
			["kind"]: $z.literal("breathe"),
			["color"]: $z.preprocess($ownFields, $z.strictObject({
				["r"]: $z.number().min(0).max(1),
				["g"]: $z.number().min(0).max(1),
				["b"]: $z.number().min(0).max(1)
			})).describe("Linear light from 0 to 1. The largest of the three is the brightness."),
			["periodSec"]: $z.number().min(2).max(20).describe("The time of one breath in seconds"),
			["weight"]: $z.number().min(0).max(1).describe("How much of this layer is added to the light")
		}).describe("The whole room at once, slowly up and down")
	]))).min(1).max(3).describe("Added on top of the base")
}));
export { $contract as RecipeDraft };
