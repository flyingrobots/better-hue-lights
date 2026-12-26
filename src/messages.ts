export const SCHEMA_VERSION = "1.0.0";

export type SchemaRef = {
  id: string;
  version: string;
};

export function schemaRef(id: string): SchemaRef {
  return { id, version: SCHEMA_VERSION };
}

export type HelpMessage = {
  _schema: SchemaRef;
  kind: "help";
  command: string;
  summary: string;
  usage: string;
};

export type HelpSchemaMessage = {
  _schema: SchemaRef;
  kind: "help_schema";
  command: string;
  output: string;
  errors: string[];
};

export type BridgeMessage = {
  _schema: SchemaRef;
  kind: "bridge";
  name: string;
  host: string;
  bridgeId: string;
  modelId: string;
};

export type PairWaitingMessage = {
  _schema: SchemaRef;
  kind: "pair_waiting";
  host: string;
  bridgeId: string;
  message: string;
};

export type PairedMessage = {
  _schema: SchemaRef;
  kind: "paired";
  host: string;
  bridgeId: string;
  credentialsPath: string;
};

export type LightMessage = {
  _schema: SchemaRef;
  kind: "light";
  id: string;
  name: string;
  on: boolean;
  brightness: number | null;
};

export type LightSetMessage = {
  _schema: SchemaRef;
  kind: "light_set";
  id: string;
  on: boolean | null;
  brightness: number | null;
};

export type ErrorMessage = {
  _schema: SchemaRef;
  kind: "error";
  code: string;
  message: string;
};

export type CliMessage =
  | HelpMessage
  | HelpSchemaMessage
  | BridgeMessage
  | PairWaitingMessage
  | PairedMessage
  | LightMessage
  | LightSetMessage
  | ErrorMessage;
