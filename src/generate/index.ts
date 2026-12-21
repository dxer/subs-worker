import type { ProxyNode } from "../types";
import { b64encode } from "../parse";

export { dumpYaml, uniqueNames } from "./yaml";
export {
  ALLOWED_RULE_FILES,
  type ClashOptions,
  type GroupsMode,
  type RulesMirror,
  type RulesMode,
  type SingboxOptions,
} from "./rules";
export { buildClash, buildClashProvider, buildClashProxies, toClashProxy } from "./clash";
export { buildSingbox, buildSingboxOutbounds, toSingboxOutbound } from "./singbox";

export function buildBase64(nodes: ProxyNode[]): string {
  return b64encode(nodes.map((n) => n.uri).join("\n"));
}
