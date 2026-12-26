import { openSession } from "../src/hue-session.ts";
import { bakeMissingThumbs } from "../src/scene-thumbs.ts";

const session = openSession();
const house = await session.snapshot({ fresh: true });
const result = await bakeMissingThumbs(house.scenes);
console.log(JSON.stringify({ kind: "thumb-bake", scenes: house.scenes.length, baked: result.baked, present: result.present }));
