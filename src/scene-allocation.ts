import { mirekToCss, xyToCss } from "./scene-palette.ts";

export type SceneActionColor = {
  on: boolean;
  brightness: number;
  xy?: { x: number; y: number };
  mirek?: number;
};

export type ScenePaletteColor = {
  x: number;
  y: number;
};

export type SceneColorShare = {
  css: string;
  hex: string;
  percent: number;
  lights: number;
  kelvin: number | null;
  label: string;
};

type Sample = {
  r: number;
  g: number;
  b: number;
  weight: number;
  mirek: number | null;
};

type Cluster = {
  r: number;
  g: number;
  b: number;
  weight: number;
  lights: number;
  mirekWeight: number;
  mirekSum: number;
  colorLights: number;
};

const CLUSTER_DISTANCE = 0.08;

export function allocateSceneColors(input: {
  actions: SceneActionColor[];
  palette: ScenePaletteColor[];
}): SceneColorShare[] {
  const samples = actionSamples(input.actions);
  const source = samples.length > 0 ? samples : paletteSamples(input.palette);
  return sharesFromSamples(source);
}

function actionSamples(actions: SceneActionColor[]): Sample[] {
  const samples: Sample[] = [];
  for (const action of actions) {
    if (!action.on) continue;
    const sample = sampleFromAction(action);
    if (sample !== null) samples.push(sample);
  }
  return samples;
}

function paletteSamples(palette: ScenePaletteColor[]): Sample[] {
  return palette.flatMap((entry) => {
    const rgb = parseCss(xyToCss(entry.x, entry.y));
    if (rgb === null) return [];
    return [{ ...rgb, weight: 1, mirek: null }];
  });
}

function sampleFromAction(action: SceneActionColor): Sample | null {
  const weight = action.brightness;
  if (action.xy !== undefined) {
    const rgb = parseCss(xyToCss(action.xy.x, action.xy.y));
    if (rgb === null) return null;
    return { ...rgb, weight, mirek: null };
  }
  if (action.mirek !== undefined) {
    const rgb = parseCss(mirekToCss(action.mirek));
    if (rgb === null) return null;
    return { ...rgb, weight, mirek: action.mirek };
  }
  return null;
}

function sharesFromSamples(samples: Sample[]): SceneColorShare[] {
  const clusters = clusterSamples(samples);
  const brightness = clusters.reduce((sum, cluster) => sum + cluster.weight, 0);
  const weighted = brightness > 0 ? clusters : clusters.map((cluster) => ({ ...cluster, weight: cluster.lights }));
  const total = weighted.reduce((sum, cluster) => sum + cluster.weight, 0);
  if (weighted.length === 0 || total <= 0) return [];
  const percents = wholePercents(weighted.map((cluster) => cluster.weight), total);
  return weighted
    .map((cluster, index) => shareFromCluster(cluster, percents[index] ?? 0))
    .filter((entry) => entry.percent > 0)
    .sort((left, right) => right.percent - left.percent || right.lights - left.lights);
}

function clusterSamples(samples: Sample[]): Cluster[] {
  const clusters: Cluster[] = [];
  for (const sample of samples) {
    const match = clusters.find((cluster) => distance(cluster, sample) < CLUSTER_DISTANCE);
    if (match === undefined) {
      clusters.push({
        r: sample.r,
        g: sample.g,
        b: sample.b,
        weight: sample.weight,
        lights: 1,
        mirekWeight: sample.mirek === null ? 0 : sample.weight > 0 ? sample.weight : 1,
        mirekSum: sample.mirek === null ? 0 : sample.mirek * (sample.weight > 0 ? sample.weight : 1),
        colorLights: sample.mirek === null ? 1 : 0,
      });
      continue;
    }
    const nextWeight = match.weight + sample.weight;
    if (nextWeight > 0 && sample.weight > 0) {
      match.r = (match.r * match.weight + sample.r * sample.weight) / nextWeight;
      match.g = (match.g * match.weight + sample.g * sample.weight) / nextWeight;
      match.b = (match.b * match.weight + sample.b * sample.weight) / nextWeight;
    } else if (nextWeight <= 0) {
      const nextLights = match.lights + 1;
      match.r = (match.r * match.lights + sample.r) / nextLights;
      match.g = (match.g * match.lights + sample.g) / nextLights;
      match.b = (match.b * match.lights + sample.b) / nextLights;
    }
    match.weight = nextWeight;
    match.lights += 1;
    if (sample.mirek === null) match.colorLights += 1;
    else if (sample.weight > 0) {
      match.mirekWeight += sample.weight;
      match.mirekSum += sample.mirek * sample.weight;
    } else if (match.mirekWeight <= 0) {
      match.mirekWeight += 1;
      match.mirekSum += sample.mirek;
    }
  }
  return clusters.sort((left, right) => right.weight - left.weight);
}

function shareFromCluster(cluster: Cluster, percent: number): SceneColorShare {
  const r = Math.round(cluster.r * 255);
  const g = Math.round(cluster.g * 255);
  const b = Math.round(cluster.b * 255);
  const kelvin =
    cluster.colorLights === 0 && cluster.mirekWeight > 0
      ? Math.round(1_000_000 / (cluster.mirekSum / cluster.mirekWeight))
      : null;
  return {
    css: `rgb(${r} ${g} ${b})`,
    hex: hexColor(r, g, b),
    percent,
    lights: cluster.lights,
    kelvin,
    label: kelvin === null ? toneName(cluster) : `${kelvin} K`,
  };
}

function wholePercents(weights: number[], total: number): number[] {
  const raw = weights.map((weight) => (weight / total) * 100);
  const floors = raw.map((value) => Math.floor(value));
  let remain = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction);
  for (const item of order) {
    if (remain <= 0) break;
    const current = floors[item.index];
    if (current === undefined) continue;
    floors[item.index] = current + 1;
    remain -= 1;
  }
  return floors;
}

function distance(cluster: Cluster, sample: Sample): number {
  const dr = cluster.r - sample.r;
  const dg = cluster.g - sample.g;
  const db = cluster.b - sample.b;
  return Math.hypot(dr, dg, db);
}

function parseCss(css: string): { r: number; g: number; b: number } | null {
  const match = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(css);
  if (match === null) return null;
  return {
    r: Number(match[1]) / 255,
    g: Number(match[2]) / 255,
    b: Number(match[3]) / 255,
  };
}

function hexColor(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function toneName(color: { r: number; g: number; b: number }): string {
  const max = Math.max(color.r, color.g, color.b);
  const min = Math.min(color.r, color.g, color.b);
  if (max - min < 0.08) return max > 0.85 ? "White" : "Neutral";
  if (color.r >= color.g && color.b >= color.g && color.r > 0.7) return "Pink";
  if (color.r >= color.g && color.r >= color.b) return color.g > 0.55 ? "Warm Amber" : "Red";
  if (color.g >= color.r && color.g >= color.b) return color.b > 0.55 ? "Teal" : "Green";
  return color.r > 0.45 ? "Violet" : "Blue";
}
