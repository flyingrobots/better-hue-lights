export type MdnsBrowseHit = {
  instanceName: string;
};

export type MdnsService = {
  host: string;
  port: number;
  bridgeId: string;
  modelId: string;
};

export function parseBrowseLine(line: string): MdnsBrowseHit | null {
  const match = line.match(/\sAdd\s+\S+\s+\d+\s+local\.\s+_hue\._tcp\.\s+(.+?)\s*$/);
  if (match === null || match[1] === undefined) return null;
  return { instanceName: decodeDnsSd(match[1]) };
}

export function parseLookup(text: string): MdnsService | null {
  const reach = text.match(/can be reached at ([^:\s]+)\.:(\d+)/);
  const bridge = text.match(/bridgeid=([0-9A-Fa-f]{16})/);
  const model = text.match(/modelid=([A-Za-z0-9]+)/);
  if (reach === null || reach[1] === undefined || reach[2] === undefined) return null;
  if (bridge === null || bridge[1] === undefined) return null;
  return {
    host: reach[1],
    port: Number(reach[2]),
    bridgeId: bridge[1].toLowerCase(),
    modelId: model?.[1] ?? "",
  };
}

function decodeDnsSd(value: string): string {
  return value.replace(/\\032/g, " ").replace(/\\ /g, " ");
}
