import type { ProxyNode, RenameRule } from "./types";

/** 常见机场信息/广告伪节点关键词。 */
const INFO_NODE_RE =
  /剩余流量|套餐到期|到期时间|过期时间|距离下次重置|下次重置|流量剩余|官网|官方网址|最新地址|最新域名|发布页|备用地址|防失联|TG群|Telegram群|电报群|交流群|客服|通知频道|到期：|流量：|剩余：|\b(expire|expires|remaining|traffic\s*left|reset\s*in)\b/i;

export function isInfoNodeName(name: string): boolean {
  return INFO_NODE_RE.test(name || "");
}

/** 拦截明显可能引发灾难性回溯的正则（如 `(a+)+`、`(a*)*`）。 */
function isSafeRegex(pattern: string): boolean {
  if (!pattern || pattern.length > 128) return false;
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern)) return false;
  return true;
}

export function sanitizeRenameRules(raw: unknown): RenameRule[] {
  if (!Array.isArray(raw)) return [];
  const out: RenameRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const find = typeof obj.find === "string" ? obj.find.slice(0, 128) : "";
    if (!find) continue;
    const replace = typeof obj.replace === "string" ? obj.replace.slice(0, 128) : "";
    const regex = obj.regex === true;
    if (regex && !isSafeRegex(find)) continue;
    out.push({ find, replace, regex });
    if (out.length >= 20) break;
  }
  return out;
}

export function applyRenameRules(nodes: ProxyNode[], rules?: RenameRule[]): ProxyNode[] {
  if (!rules || rules.length === 0) return nodes;
  const compiled: { re: RegExp | null; find: string; replace: string }[] = [];
  for (const r of rules) {
    if (!r || !r.find) continue;
    if (r.regex) {
      if (!isSafeRegex(r.find)) continue;
      try {
        compiled.push({ re: new RegExp(r.find, "g"), find: r.find, replace: r.replace ?? "" });
      } catch {
        /* 跳过非法正则 */
      }
    } else {
      compiled.push({ re: null, find: r.find, replace: r.replace ?? "" });
    }
  }
  if (compiled.length === 0) return nodes;
  return nodes.map((node) => {
    let name = node.name || "";
    for (const c of compiled) {
      name = c.re ? name.replace(c.re, c.replace) : name.split(c.find).join(c.replace);
    }
    name = name.trim() || node.name;
    if (name === node.name) return node;
    return { ...node, name };
  });
}

export const MAX_CUSTOM_RULES_CHARS = 16 * 1024;
export const MAX_CUSTOM_RULES_LINES = 200;

export function sanitizeCustomRules(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const lines = parseCustomRules(raw);
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** 清洗自定义规则行（过滤空行/注释/非法控制字符）。 */
export function parseCustomRules(raw?: string): string[] {
  if (!raw) return [];
  const text = raw.slice(0, MAX_CUSTOM_RULES_CHARS);
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cleaned = line.replace(/[\0-\x1f\x7f]+/g, "").trim();
    if (!cleaned || cleaned.startsWith("#") || cleaned.startsWith("//")) continue;
    if (!/^[A-Z0-9-]+,.+/.test(cleaned)) continue;
    out.push(cleaned);
    if (out.length >= MAX_CUSTOM_RULES_LINES) break;
  }
  return out;
}

function mapClashTargetToSingbox(target: string): { outbound?: string; action?: "reject" } | null {
  const t = target.trim();
  const upper = t.toUpperCase();
  if (upper === "DIRECT" || t.includes("直连")) return { outbound: "direct" };
  if (upper === "REJECT" || upper === "DROP" || t.includes("拦截") || t.includes("拒绝")) {
    return { action: "reject" };
  }
  if (upper === "AI" || t.includes("AI")) return { outbound: "ai" };
  return { outbound: "proxy" };
}

/** 将常见的 Clash 规则行转换为 sing-box route rule。 */
export function convertCustomRuleToSingbox(line: string): Record<string, unknown> | null {
  const parts = line.split(",").map((s) => s.trim());
  if (parts.length < 3) return null;
  const kind = parts[0].toUpperCase();
  const value = parts[1];
  const target = mapClashTargetToSingbox(parts[2]);
  if (!value || !target) return null;

  if (kind === "DOMAIN-SUFFIX") return { domain_suffix: [value], ...target };
  if (kind === "DOMAIN") return { domain: [value], ...target };
  if (kind === "DOMAIN-KEYWORD") return { domain_keyword: [value], ...target };
  if (kind === "IP-CIDR" || kind === "IP-CIDR6") return { ip_cidr: [value], ...target };
  if (kind === "PROCESS-NAME") return { process_name: [value], ...target };
  return null;
}

/** 安全格式化 Content-Disposition 头，兼容中文名与旧客户端 ASCII 回退。 */
export function buildContentDisposition(name: string, ext: "yaml" | "json" | "txt"): string {
  const safeBase = (name || "subscription").replace(/[\r\n\0-\x1f\x7f"\\/:*?<>|]+/g, "_").trim() || "subscription";
  const asciiBase = safeBase.replace(/[^\x20-\x7e]+/g, "").replace(/\s+/g, "_") || "subscription";
  const encoded = encodeURIComponent(`${safeBase}.${ext}`);
  return `attachment; filename="${asciiBase}.${ext}"; filename*=UTF-8''${encoded}`;
}
