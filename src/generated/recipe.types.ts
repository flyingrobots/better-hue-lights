// Generated from spec/recipe.graphql. Do not edit; run `bun run contracts:generate`.
/** The light under the layers. It never moves. */
export type Base = {
    r: number;
    g: number;
    b: number;
    /** How bright the base is */
    level: number;
};
/** The whole room at once, slowly up and down */
export type BreatheLayer = {
    kind: "breathe";
    color: Rgb;
    /** The time of one breath in seconds */
    periodSec: number;
    /** How much of this layer is added to the light */
    weight: number;
};
/** Bands of color that cross the room */
export type DriftLayer = {
    kind: "drift";
    /** The light passes through these in turn, then back to the first. Black gives dark gaps. */
    colors: Rgb[];
    /** Where it moves to: 0 is right, 90 is the front of the room, 180 is left, and 270 is the back */
    angleDeg: number;
    /** The distance over which all the colors pass once. 2 is as wide as the room. */
    wavelength: number;
    /** How far it moves in a second. The room is 2 across. 0.1 is slow, and 0.5 crosses the room in four seconds. */
    speed: number;
    /** How much of this layer is added to the light */
    weight: number;
};
/** Soft spots that glow for four seconds, drift a little, and go out */
export type EmbersLayer = {
    kind: "embers";
    color: Rgb;
    /** Where they drift to: 0 is right, 90 is the front of the room, 180 is left, and 270 is the back */
    angleDeg: number;
    /** How many are born in a second */
    rate: number;
    /** How far one ember's light reaches. The room is 2 across. */
    size: number;
    /** How much of this layer is added to the light */
    weight: number;
};
/** A light pattern as data: a base color with up to three moving layers */
export type PatternRecipe = {
    /** Leave it out for a new recipe. With the id of a saved recipe, or of a preview, it replaces that one. */
    id: string;
    /** Short, as a person would call it. At most 40 characters. */
    name: string;
    /** One sentence about how it looks. At most 120 characters. */
    detail?: string;
    base: Base;
    /** Added on top of the base */
    layers: RecipeLayer[];
};
/** A place in the room. x goes from -1 at the left to 1 at the right, and y from -1 at the back to 1 at the front. */
export type Point = {
    x: number;
    y: number;
};
/** Rings of color that grow from a center */
export type RadialLayer = {
    kind: "radial";
    /** The light passes through these in turn, then back to the first. Black gives dark gaps. */
    colors: Rgb[];
    center: Point;
    /** How far a ring grows in a second. The room is 2 across. 0.1 is slow, and 0.5 crosses the room in four seconds. */
    speed: number;
    /** How much of this layer is added to the light */
    weight: number;
};
export type RecipeLayer = DriftLayer | RadialLayer | EmbersLayer | BreatheLayer;
/** Linear light from 0 to 1. The largest of the three is the brightness. */
export type Rgb = {
    r: number;
    g: number;
    b: number;
};
/** A light pattern as data: a base color with up to three moving layers */
export type RecipeDraft = {
    /** Leave it out for a new recipe. With the id of a saved recipe, or of a preview, it replaces that one. */
    id?: string;
    /** Short, as a person would call it. At most 40 characters. */
    name: string;
    /** One sentence about how it looks. At most 120 characters. */
    detail?: string;
    base: Base;
    /** Added on top of the base */
    layers: RecipeLayer[];
};
