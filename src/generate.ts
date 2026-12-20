import type { ProxyNode } from "./types";
import { b64encode } from "./parse";
import { detectNodeRegion, REGION_ORDER } from "./store";

/* ----------------------------- 极简 YAML 输出 ----------------------------- */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  // JSON 双引号字符串同时也是合法的 YAML 双引号标量
  return JSON.stringify(String(v));
}

function keyStr(k: string): string {
  return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
}

function emit(value: unknown, indent: number): string {
  const pad = "  ".repeat(indent);

  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]\n`;
    let out = "";
    for (const item of value) {
      if (Array.isArray(item) || isPlainObject(item)) {
        out += `${pad}-\n${emit(item, indent + 1)}`;
      } else {
        out += `${pad}- ${scalar(item)}\n`;
      }
    }
    return out;
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) return `${pad}{}\n`;
    let out = "";
    for (const k of keys) {
      const v = value[k];
      if (Array.isArray(v) || isPlainObject(v)) {
        const empty = Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0;
        if (empty) {
          out += `${pad}${keyStr(k)}: ${Array.isArray(v) ? "[]" : "{}"}\n`;
        } else {
          out += `${pad}${keyStr(k)}:\n${emit(v, indent + 1)}`;
        }
      } else {
        out += `${pad}${keyStr(k)}: ${scalar(v)}\n`;
      }
    }
    return out;
  }

  return `${pad}${scalar(value)}\n`;
}

export function dumpYaml(obj: unknown): string {
  return emit(obj, 0);
}

/* ----------------------------- 公共 ----------------------------- */

export function uniqueNames(nodes: ProxyNode[]): string[] {
  const used = new Map<string, number>();
  return nodes.map((n, i) => {
    const base = (n.name && n.name.trim()) || `${n.type}-${i + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function parseSsPlugin(raw: string): {
  clashPlugin?: string;
  clashOpts?: Record<string, unknown>;
  sbPlugin?: string;
  sbOpts?: string;
} {
  const parts = raw.split(";").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return {};
  const name = parts[0];
  const kv: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf("=");
    if (i >= 0) kv[p.slice(0, i)] = p.slice(i + 1);
    else kv[p] = "true";
  }

  if (name.startsWith("obfs")) {
    return {
      clashPlugin: "obfs",
      clashOpts: { mode: kv["obfs"] || kv["mode"] || "http", host: kv["obfs-host"] || kv["host"] },
      sbPlugin: "obfs-local",
      sbOpts: parts.slice(1).join(";"),
    };
  }
  if (name === "v2ray-plugin") {
    return {
      clashPlugin: "v2ray-plugin",
      clashOpts: {
        mode: kv["mode"] || "websocket",
        host: kv["host"] || "",
        path: kv["path"] || "/",
        tls: kv["tls"] === "true",
      },
      sbPlugin: "v2ray-plugin",
      sbOpts: parts.slice(1).join(";"),
    };
  }
  if (name === "shadow-tls") {
    const opts: Record<string, unknown> = {};
    if (kv["host"]) opts.host = kv["host"];
    if (kv["password"]) opts.password = kv["password"];
    if (kv["version"]) {
      const v = parseInt(kv["version"], 10);
      if (Number.isFinite(v) && v > 0) opts.version = v;
    }
    return {
      clashPlugin: "shadow-tls",
      clashOpts: opts,
    };
  }
  return {};
}

/* ----------------------------- Clash ----------------------------- */

function formatClashSpeed(raw: string): string {
  const s = raw.trim();
  return /^\d+$/.test(s) ? `${s} Mbps` : s;
}

function parseBandwidthMbps(raw: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kmg]?)/i.exec(raw);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const unit = m[2].toLowerCase();
  if (unit === "g") return Math.round(val * 1000);
  if (unit === "k") return Math.max(1, Math.round(val / 1000));
  return Math.round(val);
}

function formatClashHopInterval(raw: string): number | string {
  const s = raw.trim().replace(/s$/i, "");
  return /^\d+$/.test(s) ? parseInt(s, 10) : raw.trim();
}

function toSingboxServerPorts(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^(\d{1,5})\s*[-:]\s*(\d{1,5})$/.exec(part);
      if (m) return `${m[1]}:${m[2]}`;
      if (/^\d{1,5}$/.test(part)) return `${part}:${part}`;
      return part;
    });
}

function parseHopIntervalSingbox(raw: string): { interval: string; max?: string } {
  const s = raw.trim();
  const range = /^(\d+)\s*s?\s*[-–]\s*(\d+)\s*s?$/i.exec(s);
  if (range) return { interval: `${range[1]}s`, max: `${range[2]}s` };
  if (/^\d+$/.test(s)) return { interval: `${s}s` };
  return { interval: s };
}

function parseExtraJson(raw?: string): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toClashProxy(node: ProxyNode, name: string): Record<string, unknown> {
  const p: Record<string, unknown> = {
    name,
    type: node.type,
    server: node.server,
    port: node.port,
    udp: true,
  };

  if (node.type === "vmess") {
    p.uuid = node.uuid ?? "";
    p.alterId = node.alterId ?? 0;
    p.cipher = node.security || "auto";
  } else if (node.type === "vless") {
    p.uuid = node.uuid ?? "";
    if (node.flow) p.flow = node.flow;
  } else if (node.type === "trojan") {
    p.password = node.password ?? "";
  } else if (node.type === "ss") {
    p.cipher = node.method ?? "";
    p.password = node.password ?? "";
    if (node.plugin) {
      const pl = parseSsPlugin(node.plugin);
      if (pl.clashPlugin) {
        p.plugin = pl.clashPlugin;
        if (pl.clashOpts && Object.keys(pl.clashOpts).length > 0) p["plugin-opts"] = pl.clashOpts;
      }
    }
  } else if (node.type === "hysteria2") {
    p.password = node.password ?? "";
    if (node.ports) {
      // 保留 port 以兼容严格要求 port 字段的 Clash 解析器（如 Karing）；Mihomo 会在存在 ports 时忽略 port
      p.ports = node.ports;
    }
    if (node.hopInterval) p["hop-interval"] = formatClashHopInterval(node.hopInterval);
    if (node.obfs && node.obfs.toLowerCase() !== "none") {
      p.obfs = node.obfs;
      if (node.obfsPassword) p["obfs-password"] = node.obfsPassword;
    }
    if (node.up) p.up = formatClashSpeed(node.up);
    if (node.down) p.down = formatClashSpeed(node.down);
    if (node.certPin) p.fingerprint = node.certPin;
  } else if (node.type === "tuic") {
    p.uuid = node.uuid ?? "";
    p.password = node.password ?? "";
    p["congestion-controller"] = node.congestionControl || "cubic";
    p["udp-relay-mode"] = node.udpRelayMode || "native";
    if (node.reduceRtt) p["reduce-rtt"] = true;
    if (node.disableSni) p["disable-sni"] = true;
  } else if (node.type === "anytls") {
    p.password = node.password ?? "";
  } else if (node.type === "trusttunnel") {
    if (node.username !== undefined) p.username = node.username;
    p.password = node.password ?? "";
    if (node.quic) p.quic = true;
    if (node.congestionControl) p["congestion-controller"] = node.congestionControl;
    if (node.bbrProfile) p["bbr-profile"] = node.bbrProfile;
    if (node.maxConnections) p["max-connections"] = node.maxConnections;
    if (node.minStreams) p["min-streams"] = node.minStreams;
    if (node.maxStreams) p["max-streams"] = node.maxStreams;
  } else if (node.type === "snell") {
    p.psk = node.psk ?? node.password ?? "";
    if (node.snellVersion) p.version = node.snellVersion;
    if (node.reuse !== undefined) p.reuse = node.reuse;
    if (node.snellVersion && node.snellVersion < 3) delete p.udp;
    if (node.fingerprint) p["client-fingerprint"] = node.fingerprint;
    if (node.snellObfsMode) {
      const obfsOpts: Record<string, unknown> = { mode: node.snellObfsMode };
      if (node.snellObfsHost) obfsOpts.host = node.snellObfsHost;
      if (node.snellObfsPassword) obfsOpts.password = node.snellObfsPassword;
      if (node.snellObfsVersion) obfsOpts.version = node.snellObfsVersion;
      if (node.snellObfsAlpn?.length) obfsOpts.alpn = node.snellObfsAlpn;
      p["obfs-opts"] = obfsOpts;
    }
  }

  // TLS：vmess/vless 用 servername + 显式 tls；snell 不用 TLS；其余协议用 sni
  if (node.tls && node.type !== "snell") {
    const sni = node.sni || node.wsHost || node.server;
    if (node.type === "vmess" || node.type === "vless") {
      p.tls = true;
      p.servername = sni;
      if (node.alpn?.length) p.alpn = node.alpn;
      if (node.fingerprint) p["client-fingerprint"] = node.fingerprint;
      if (node.realityPublicKey) {
        p["reality-opts"] = {
          "public-key": node.realityPublicKey,
          ...(node.realityShortId ? { "short-id": node.realityShortId } : {}),
        };
        if (!p["client-fingerprint"]) p["client-fingerprint"] = "chrome";
      }
    } else {
      if (sni) p.sni = sni;
      if (node.alpn?.length) p.alpn = node.alpn;
      if (node.fingerprint) p["client-fingerprint"] = node.fingerprint;
    }
    if (node.allowInsecure) p["skip-cert-verify"] = true;
  }

  // 传输层
  const net = node.network || "tcp";
  if (node.type !== "ss" && node.type !== "snell" && node.type !== "trusttunnel") {
    if (net === "ws" || net === "httpupgrade") {
      p.network = "ws";
      const ws: Record<string, unknown> = { path: node.wsPath || "/" };
      if (node.wsHost) ws.headers = { Host: node.wsHost };
      if (net === "httpupgrade") ws["v2ray-http-upgrade"] = true;
      if (net === "ws" && node.wsMaxEarlyData) {
        ws["max-early-data"] = node.wsMaxEarlyData;
        ws["early-data-header-name"] = node.wsEarlyDataHeaderName || "Sec-WebSocket-Protocol";
      }
      p["ws-opts"] = ws;
    } else if (net === "grpc") {
      p.network = "grpc";
      p["grpc-opts"] = { "grpc-service-name": node.grpcServiceName || "" };
    } else if (net === "h2" || net === "http") {
      p.network = "h2";
      p["h2-opts"] = {
        host: node.httpHost ? [node.httpHost] : [],
        path: node.httpPath || "/",
      };
    } else if (net === "xhttp" || net === "splithttp") {
      p.network = "xhttp";
      const xhttp: Record<string, unknown> = { path: node.xhttpPath || "/" };
      if (node.xhttpHost) xhttp.host = node.xhttpHost;
      if (node.xhttpMode) xhttp.mode = node.xhttpMode;
      if (node.xhttpHeaders && Object.keys(node.xhttpHeaders).length > 0) {
        xhttp.headers = node.xhttpHeaders;
      }
      if (node.xhttpNoGrpcHeader !== undefined) xhttp["no-grpc-header"] = node.xhttpNoGrpcHeader;
      const extra = parseExtraJson(node.xhttpExtra);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          if (!(k in xhttp)) xhttp[k] = v;
        }
      }
      p["xhttp-opts"] = xhttp;
    }
  }

  return p;
}

export function buildClashProxies(nodes: ProxyNode[]): { names: string[]; proxies: Record<string, unknown>[] } {
  const names = uniqueNames(nodes);
  const proxies = nodes.map((n, i) => toClashProxy(n, names[i]));
  return { names, proxies };
}

export function buildClashProvider(nodes: ProxyNode[]): string {
  const { proxies } = buildClashProxies(nodes);
  return dumpYaml({ proxies });
}

export type RulesMode = "full" | "lite";
export type RulesMirror = "jsdelivr" | "ghfast" | "self";
export type GroupsMode = "default" | "region";

export interface ClashOptions {
  rules?: RulesMode;
  mirror?: RulesMirror;
  origin?: string;
  groups?: GroupsMode;
  adblock?: boolean;
}

export interface SingboxOptions {
  tun?: boolean;
  rules?: RulesMode;
  mirror?: RulesMirror;
  origin?: string;
  adblock?: boolean;
}

export const ALLOWED_RULE_FILES = new Set<string>([
  "geosite/private.mrs",
  "geoip/private.mrs",
  "geosite/category-ai-!cn.mrs",
  "geosite/geolocation-!cn.mrs",
  "geosite/cn.mrs",
  "geoip/cn.mrs",
  "geosite/category-ads-all.mrs",
  "geosite/private.srs",
  "geoip/private.srs",
  "geosite/category-ai-!cn.srs",
  "geosite/geolocation-!cn.srs",
  "geosite/cn.srs",
  "geoip/cn.srs",
  "geosite/category-ads-all.srs",
]);

const RULES_MIRROR_DOMAINS = ["testingcf.jsdelivr.net", "ghfast.top"];

function mirrorDirectDomains(mirror: RulesMirror, origin?: string): string[] {
  const domains = [...RULES_MIRROR_DOMAINS];
  if (mirror === "self" && origin) {
    try {
      const host = new URL(origin).hostname;
      if (host && !domains.includes(host)) domains.push(host);
    } catch {
      /* ignore invalid origin */
    }
  }
  return domains;
}

function clashRuleUrl(mirror: RulesMirror, relPath: string, origin?: string): string {
  if (mirror === "self" && origin) {
    return `${origin}/rules/meta/${relPath}`;
  }
  if (mirror === "ghfast") {
    return `https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/${relPath}`;
  }
  return `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/${relPath}`;
}

function singboxRuleUrl(mirror: RulesMirror, relPath: string, origin?: string): string {
  if (mirror === "self" && origin) {
    return `${origin}/rules/sing/${relPath}`;
  }
  if (mirror === "ghfast") {
    return `https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/sing/geo/${relPath}`;
  }
  return `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/${relPath}`;
}

const CLASH_TEST_URL = "https://www.gstatic.com/generate_204";
const CLASH_CN_DOH = ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"];
const CLASH_PROXY_DOH = ["https://1.1.1.1/dns-query", "https://dns.google/dns-query"];

const CLASH_PRIVATE_RULES = [
  "DOMAIN-SUFFIX,local,🎯 全球直连",
  "DOMAIN-SUFFIX,lan,🎯 全球直连",
  "DOMAIN-SUFFIX,localhost,🎯 全球直连",
  "IP-CIDR,127.0.0.0/8,🎯 全球直连,no-resolve",
  "IP-CIDR,10.0.0.0/8,🎯 全球直连,no-resolve",
  "IP-CIDR,172.16.0.0/12,🎯 全球直连,no-resolve",
  "IP-CIDR,192.168.0.0/16,🎯 全球直连,no-resolve",
  "IP-CIDR,100.64.0.0/10,🎯 全球直连,no-resolve",
  "IP-CIDR,169.254.0.0/16,🎯 全球直连,no-resolve",
  "IP-CIDR,224.0.0.0/4,🎯 全球直连,no-resolve",
  "IP-CIDR6,::1/128,🎯 全球直连,no-resolve",
  "IP-CIDR6,fc00::/7,🎯 全球直连,no-resolve",
  "IP-CIDR6,fe80::/10,🎯 全球直连,no-resolve",
];

const CLASH_AI_DOMAINS = [
  "openai.com",
  "chatgpt.com",
  "oaistatic.com",
  "oaiusercontent.com",
  "auth0.com",
  "anthropic.com",
  "claude.ai",
  "gemini.google.com",
  "bard.google.com",
  "generativelanguage.googleapis.com",
  "aistudio.google.com",
  "ai.google.dev",
  "perplexity.ai",
  "x.ai",
  "grok.com",
  "copilot.microsoft.com",
  "cursor.sh",
  "cursor.com",
];

const CLASH_PROXY_DOMAINS = [
  "google.com",
  "google.com.hk",
  "googleapis.com",
  "gstatic.com",
  "googleusercontent.com",
  "youtube.com",
  "ytimg.com",
  "googlevideo.com",
  "youtu.be",
  "github.com",
  "githubusercontent.com",
  "githubassets.com",
  "github.io",
  "x.com",
  "twitter.com",
  "twimg.com",
  "t.co",
  "telegram.org",
  "t.me",
  "tdesktop.com",
  "discord.com",
  "discordapp.com",
  "discordapp.net",
  "discord.gg",
  "reddit.com",
  "redd.it",
  "wikipedia.org",
  "wikimedia.org",
  "netflix.com",
  "nflxvideo.net",
  "nflximg.net",
  "spotify.com",
  "twitch.tv",
  "cloudflare.com",
  "workers.dev",
  "pages.dev",
  "v2ex.com",
  "medium.com",
  "docker.com",
  "ghcr.io",
  "npmjs.org",
  "pypi.org",
];

const CLASH_TELEGRAM_CIDRS = [
  "IP-CIDR,91.108.4.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.8.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.12.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.16.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.56.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,149.154.160.0/20,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:67c:4e8::/48,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:b28:f23d::/48,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:b28:f23f::/48,🚀 节点选择,no-resolve",
];

const CLASH_CN_DOMAINS = [
  "cn",
  "qq.com",
  "weixin.qq.com",
  "wechat.com",
  "tenpay.com",
  "qpic.cn",
  "gtimg.com",
  "taobao.com",
  "tmall.com",
  "alipay.com",
  "alipayobjects.com",
  "alicdn.com",
  "aliyun.com",
  "jd.com",
  "360buyimg.com",
  "baidu.com",
  "bdstatic.com",
  "bcebos.com",
  "bilibili.com",
  "bilivideo.com",
  "hdslb.com",
  "zhihu.com",
  "zhimg.com",
  "163.com",
  "126.com",
  "netease.com",
  "douyin.com",
  "iesdouyin.com",
  "bytedance.com",
  "toutiao.com",
  "weibo.com",
  "sina.com.cn",
  "meituan.com",
  "dianping.com",
  "xiaomi.com",
  "mi.com",
  "miui.com",
  "huawei.com",
  "dbankcdn.com",
  "pinduoduo.com",
  "yangkeduo.com",
  "ctrip.com",
  "12306.cn",
  "wps.com",
  "dingtalk.com",
  "feishu.cn",
  "gitee.com",
  "csdn.net",
  "apple.com",
  "icloud.com",
  "cdn-apple.com",
  "mzstatic.com",
  "steamcontent.com",
  "steamstatic.com",
  "quark.cn",
];

export function buildClash(nodes: ProxyNode[], opts: ClashOptions = {}): string {
  const { names, proxies } = buildClashProxies(nodes);
  const rulesMode: RulesMode = opts.rules === "lite" ? "lite" : "full";
  const mirror: RulesMirror =
    opts.mirror === "ghfast" ? "ghfast" : opts.mirror === "self" && opts.origin ? "self" : "jsdelivr";
  const adblock = Boolean(opts.adblock);
  const useRegionGroups = opts.groups === "region";
  const directRuleDomains = mirrorDirectDomains(mirror, opts.origin);

  const rules =
    rulesMode === "full"
      ? [
          ...directRuleDomains.map((d) => `DOMAIN,${d},🎯 全球直连`),
          "DST-PORT,853,REJECT",
          ...(adblock ? ["RULE-SET,ads_domain,REJECT"] : []),
          "RULE-SET,private_domain,🎯 全球直连",
          "RULE-SET,private_ip,🎯 全球直连,no-resolve",
          ...CLASH_PRIVATE_RULES,
          "RULE-SET,ai_domain,🤖 AI服务",
          ...CLASH_AI_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🤖 AI服务`),
          "RULE-SET,geolocation_non_cn,🚀 节点选择",
          ...CLASH_PROXY_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🚀 节点选择`),
          ...CLASH_TELEGRAM_CIDRS,
          "RULE-SET,cn_domain,🎯 全球直连",
          "RULE-SET,cn_ip,🎯 全球直连,no-resolve",
          "GEOIP,LAN,🎯 全球直连,no-resolve",
          "GEOIP,CN,🎯 全球直连,no-resolve",
          "MATCH,🐟 漏网之鱼",
        ]
      : [
          "DST-PORT,853,REJECT",
          ...CLASH_PRIVATE_RULES,
          ...CLASH_AI_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🤖 AI服务`),
          ...CLASH_PROXY_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🚀 节点选择`),
          ...CLASH_TELEGRAM_CIDRS,
          ...CLASH_CN_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🎯 全球直连`),
          "GEOIP,LAN,🎯 全球直连,no-resolve",
          "GEOIP,CN,🎯 全球直连,no-resolve",
          "MATCH,🐟 漏网之鱼",
        ];

  const nameserverPolicy: Record<string, string[]> = {
    "+.lan,+.local,localhost": ["system"],
  };
  if (rulesMode === "full") {
    nameserverPolicy["RULE-SET:private_domain"] = ["system"];
    nameserverPolicy[directRuleDomains.join(",")] = CLASH_CN_DOH;
    nameserverPolicy["RULE-SET:cn_domain"] = CLASH_CN_DOH;
  } else {
    nameserverPolicy[CLASH_CN_DOMAINS.map((d) => `+.${d}`).join(",")] = CLASH_CN_DOH;
  }

  const ruleProviders: Record<string, unknown> | undefined =
    rulesMode === "full"
      ? {
          ...(adblock
            ? {
                ads_domain: {
                  type: "http",
                  behavior: "domain",
                  format: "mrs",
                  url: clashRuleUrl(mirror, "geosite/category-ads-all.mrs", opts.origin),
                  path: "./ruleset/ads_domain.mrs",
                  interval: 86400,
                },
              }
            : {}),
          private_domain: {
            type: "http",
            behavior: "domain",
            format: "mrs",
            url: clashRuleUrl(mirror, "geosite/private.mrs", opts.origin),
            path: "./ruleset/private_domain.mrs",
            interval: 86400,
          },
          private_ip: {
            type: "http",
            behavior: "ipcidr",
            format: "mrs",
            url: clashRuleUrl(mirror, "geoip/private.mrs", opts.origin),
            path: "./ruleset/private_ip.mrs",
            interval: 86400,
          },
          ai_domain: {
            type: "http",
            behavior: "domain",
            format: "mrs",
            url: clashRuleUrl(mirror, "geosite/category-ai-!cn.mrs", opts.origin),
            path: "./ruleset/ai_domain.mrs",
            interval: 86400,
          },
          geolocation_non_cn: {
            type: "http",
            behavior: "domain",
            format: "mrs",
            url: clashRuleUrl(mirror, "geosite/geolocation-!cn.mrs", opts.origin),
            path: "./ruleset/geolocation_non_cn.mrs",
            interval: 86400,
          },
          cn_domain: {
            type: "http",
            behavior: "domain",
            format: "mrs",
            url: clashRuleUrl(mirror, "geosite/cn.mrs", opts.origin),
            path: "./ruleset/cn_domain.mrs",
            interval: 86400,
          },
          cn_ip: {
            type: "http",
            behavior: "ipcidr",
            format: "mrs",
            url: clashRuleUrl(mirror, "geoip/cn.mrs", opts.origin),
            path: "./ruleset/cn_ip.mrs",
            interval: 86400,
          },
        }
      : undefined;

  const regionGroups: Record<string, unknown>[] = [];
  const regionNames: string[] = [];
  const nonHkRegionNames: string[] = [];
  const nonHkNodeNames: string[] = [];
  if (useRegionGroups) {
    const byRegion = new Map<string, string[]>();
    for (const name of names) {
      const region = detectNodeRegion(name);
      const list = byRegion.get(region) ?? [];
      list.push(name);
      byRegion.set(region, list);
      if (region !== "🇭🇰 香港") nonHkNodeNames.push(name);
    }
    for (const region of REGION_ORDER) {
      const list = byRegion.get(region);
      if (!list || list.length === 0) continue;
      regionNames.push(region);
      if (region !== "🇭🇰 香港") nonHkRegionNames.push(region);
      regionGroups.push({
        name: region,
        type: "url-test",
        url: CLASH_TEST_URL,
        interval: 300,
        tolerance: 50,
        proxies: list,
      });
    }
  }

  const aiProxies =
    useRegionGroups && nonHkNodeNames.length > 0
      ? [...nonHkRegionNames, "🚀 节点选择", ...nonHkNodeNames, "DIRECT"]
      : ["🚀 节点选择", "♻️ 自动选择", ...names, "DIRECT"];

  const config: Record<string, unknown> = {
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    sniffer: {
      enable: true,
      "override-destination": true,
      sniff: {
        HTTP: { ports: [80, "8080-8880"] },
        TLS: { ports: [443, 8443] },
        QUIC: { ports: [443, 8443] },
      },
      "skip-domain": ["Mijia Cloud", "+.push.apple.com"],
    },
    dns: {
      enable: true,
      listen: "127.0.0.1:1053",
      ipv6: false,
      "enhanced-mode": "fake-ip",
      "fake-ip-range": "198.18.0.1/16",
      "fake-ip-filter-mode": "blacklist",
      "fake-ip-filter": [
        "*.lan",
        "*.local",
        "localhost.ptlogin2.qq.com",
        "+.stun.*.*",
        "time.*.com",
        "time.apple.com",
        "ntp.*.com",
        "+.pool.ntp.org",
        "*.msftconnecttest.com",
        "*.msftncsi.com",
        "+.push.apple.com",
      ],
      "respect-rules": true,
      "default-nameserver": ["223.5.5.5", "119.29.29.29"],
      "proxy-server-nameserver": CLASH_CN_DOH,
      "direct-nameserver": CLASH_CN_DOH,
      // 默认仅走代理侧境外 DoH，避免把境外域名双发给国内 DNS 造成泄露
      nameserver: CLASH_PROXY_DOH,
      "nameserver-policy": nameserverPolicy,
    },
    proxies,
    "proxy-groups": [
      {
        name: "🚀 节点选择",
        type: "select",
        proxies: ["♻️ 自动选择", "🔯 故障转移", ...regionNames, ...names, "DIRECT"],
      },
      {
        name: "♻️ 自动选择",
        type: "url-test",
        url: CLASH_TEST_URL,
        interval: 300,
        tolerance: 50,
        proxies: names,
      },
      {
        name: "🔯 故障转移",
        type: "fallback",
        url: CLASH_TEST_URL,
        interval: 300,
        proxies: names,
      },
      {
        name: "🤖 AI服务",
        type: "select",
        proxies: aiProxies,
      },
      {
        name: "🎯 全球直连",
        type: "select",
        proxies: ["DIRECT", "🚀 节点选择"],
      },
      {
        name: "🐟 漏网之鱼",
        type: "select",
        proxies: ["🚀 节点选择", "♻️ 自动选择", "🎯 全球直连"],
      },
      ...regionGroups,
    ],
    ...(ruleProviders ? { "rule-providers": ruleProviders } : {}),
    rules,
  };
  return dumpYaml(config);
}

/* ----------------------------- sing-box ----------------------------- */

function toSingboxOutbound(node: ProxyNode, tag: string): Record<string, unknown> {
  const type = node.type === "ss" ? "shadowsocks" : node.type;
  const out: Record<string, unknown> = {
    type,
    tag,
    server: node.server,
    server_port: node.port,
  };

  if (node.type === "vmess") {
    out.uuid = node.uuid ?? "";
    out.security = node.security || "auto";
    out.alter_id = node.alterId ?? 0;
  } else if (node.type === "vless") {
    out.uuid = node.uuid ?? "";
    if (node.flow) out.flow = node.flow;
  } else if (node.type === "trojan") {
    out.password = node.password ?? "";
  } else if (node.type === "ss") {
    out.method = node.method ?? "";
    out.password = node.password ?? "";
    if (node.plugin) {
      const pl = parseSsPlugin(node.plugin);
      if (pl.sbPlugin) {
        out.plugin = pl.sbPlugin;
        if (pl.sbOpts) out.plugin_opts = pl.sbOpts;
      }
    }
  } else if (node.type === "hysteria2") {
    out.password = node.password ?? "";
    if (node.ports) {
      delete out.server_port;
      out.server_ports = toSingboxServerPorts(node.ports);
    }
    if (node.hopInterval) {
      // 不输出 hop_interval_max（仅 sing-box 1.14+ 支持），避免 1.12/1.13 及 Karing 报 unknown field
      const hop = parseHopIntervalSingbox(node.hopInterval);
      out.hop_interval = hop.interval;
    }
    if (node.obfs && node.obfs.trim().toLowerCase() === "salamander" && node.obfsPassword) {
      out.obfs = { type: "salamander", password: node.obfsPassword };
    }
    if (node.up) {
      const mbps = parseBandwidthMbps(node.up);
      if (mbps) out.up_mbps = mbps;
    }
    if (node.down) {
      const mbps = parseBandwidthMbps(node.down);
      if (mbps) out.down_mbps = mbps;
    }
  } else if (node.type === "tuic") {
    out.uuid = node.uuid ?? "";
    out.password = node.password ?? "";
    out.congestion_control = node.congestionControl || "cubic";
    out.udp_relay_mode = node.udpRelayMode || "native";
    if (node.reduceRtt) out.zero_rtt_handshake = true;
  } else if (node.type === "anytls") {
    out.password = node.password ?? "";
    out.idle_session_check_interval = "30s";
    out.idle_session_timeout = "30s";
    out.min_idle_session = 5;
  } else if (node.type === "trusttunnel") {
    if (node.username !== undefined) out.username = node.username;
    out.password = node.password ?? "";
  } else if (node.type === "snell") {
    // sing-box 原生支持 Snell v4 / v6（v5 按 v4 映射）
    const version = node.snellVersion === 6 ? 6 : 4;
    out.version = version;
    out.psk = node.psk ?? node.password ?? "";
    if (node.reuse !== undefined) out.reuse = node.reuse;
    if (version === 6) {
      if (node.snellMode) out.mode = node.snellMode;
    } else if (node.snellObfsMode === "http") {
      out.obfs_mode = "http";
      if (node.snellObfsHost) out.obfs_host = node.snellObfsHost;
    }
  }

  // TLS
  const needTls =
    node.type !== "snell" &&
    (Boolean(node.tls) ||
      node.type === "trojan" ||
      node.type === "hysteria2" ||
      node.type === "tuic" ||
      node.type === "anytls" ||
      node.type === "trusttunnel");
  if (needTls) {
    const tls: Record<string, unknown> = { enabled: true };
    const sni = node.sni || node.wsHost || node.server;
    if (sni) tls.server_name = sni;
    if (node.disableSni) tls.disable_sni = true;
    if (node.allowInsecure) tls.insecure = true;
    if (node.alpn?.length) tls.alpn = node.alpn;
    // sing-box certificate_public_key_sha256 仅接受 Base64 编码的 32 字节公钥哈希，
    // 跳过 hy2 pinSHA256 / Clash fingerprint 常见的 Hex 证书指纹，避免解码报错。
    if (node.certPin && /^[A-Za-z0-9+/]{43}=$/.test(node.certPin.trim())) {
      tls.certificate_public_key_sha256 = [node.certPin.trim()];
    }
    // QUIC 协议（hysteria2 / tuic）不支持 uTLS，避免 Karing / sing-box 报 Unsupported usage for uTLS
    const allowUtls = node.type !== "hysteria2" && node.type !== "tuic";
    if (allowUtls && node.fingerprint) tls.utls = { enabled: true, fingerprint: node.fingerprint };
    if (node.realityPublicKey) {
      tls.reality = {
        enabled: true,
        public_key: node.realityPublicKey,
        ...(node.realityShortId ? { short_id: node.realityShortId } : {}),
      };
      if (allowUtls && !tls.utls) tls.utls = { enabled: true, fingerprint: node.fingerprint || "chrome" };
    }
    out.tls = tls;
  }

  // 传输层
  const net = node.network || "tcp";
  if (node.type !== "ss" && node.type !== "snell" && node.type !== "trusttunnel") {
    if (net === "ws") {
      const tr: Record<string, unknown> = { type: "ws" };
      if (node.wsPath) tr.path = node.wsPath;
      if (node.wsHost) tr.headers = { Host: node.wsHost };
      if (node.wsMaxEarlyData) {
        tr.max_early_data = node.wsMaxEarlyData;
        tr.early_data_header_name = node.wsEarlyDataHeaderName || "Sec-WebSocket-Protocol";
      }
      out.transport = tr;
    } else if (net === "httpupgrade") {
      const tr: Record<string, unknown> = { type: "httpupgrade", path: node.wsPath || "/" };
      if (node.wsHost) tr.host = node.wsHost;
      out.transport = tr;
    } else if (net === "grpc") {
      out.transport = { type: "grpc", service_name: node.grpcServiceName || "" };
    } else if (net === "h2" || net === "http") {
      const tr: Record<string, unknown> = { type: "http" };
      if (node.httpHost) tr.host = [node.httpHost];
      if (node.httpPath) tr.path = node.httpPath;
      out.transport = tr;
    } else if (net === "xhttp" || net === "splithttp") {
      const tr: Record<string, unknown> = { type: "xhttp", path: node.xhttpPath || "/" };
      if (node.xhttpHost) tr.host = node.xhttpHost;
      if (node.xhttpMode) tr.mode = node.xhttpMode;
      out.transport = tr;
    }
  }

  return out;
}

const SB_LOCAL_DOMAINS = ["local", "lan", "localhost"];
const SB_TELEGRAM_CIDRS = [
  "91.108.4.0/22",
  "91.108.8.0/22",
  "91.108.12.0/22",
  "91.108.16.0/22",
  "91.108.56.0/22",
  "149.154.160.0/20",
  "2001:67c:4e8::/48",
  "2001:b28:f23d::/48",
  "2001:b28:f23f::/48",
];

export function buildSingbox(nodes: ProxyNode[], opts: SingboxOptions = {}): string {
  const rulesMode: RulesMode = opts.rules === "lite" ? "lite" : "full";
  const mirror: RulesMirror =
    opts.mirror === "ghfast" ? "ghfast" : opts.mirror === "self" && opts.origin ? "self" : "jsdelivr";
  const useTun = opts.tun !== false;
  const adblock = Boolean(opts.adblock);
  const directRuleDomains = mirrorDirectDomains(mirror, opts.origin);

  const names = uniqueNames(nodes);
  const outbounds = nodes.map((n, i) => toSingboxOutbound(n, names[i]));
  outbounds.push({
    type: "urltest",
    tag: "auto",
    outbounds: names,
    url: CLASH_TEST_URL,
    interval: "5m",
    tolerance: 50,
  });
  outbounds.push({
    type: "selector",
    tag: "proxy",
    outbounds: ["auto", ...names, "direct"],
    default: "auto",
  });
  outbounds.push({
    type: "selector",
    tag: "ai",
    outbounds: ["proxy", "auto", ...names, "direct"],
    default: "proxy",
  });
  outbounds.push({ type: "direct", tag: "direct" });

  const inbounds: Record<string, unknown>[] = [];
  if (useTun) {
    inbounds.push({
      type: "tun",
      tag: "tun-in",
      address: ["172.19.0.1/30", "fdfe:dcba:9876::1/126"],
      stack: "mixed",
      auto_route: true,
      strict_route: true,
    });
  }
  inbounds.push({
    type: "mixed",
    tag: "mixed-in",
    listen: "127.0.0.1",
    listen_port: 2080,
  });

  const dnsServers: Record<string, unknown>[] = [
    { tag: "dns_local", type: "local" },
    { tag: "dns_direct", type: "https", server: "223.5.5.5", path: "/dns-query" },
    { tag: "dns_proxy", type: "https", server: "1.1.1.1", path: "/dns-query", detour: "proxy" },
  ];
  if (useTun) {
    dnsServers.push({ tag: "dns_fakeip", type: "fakeip", inet4_range: "198.18.0.0/15" });
  }

  const dnsRules: Record<string, unknown>[] = [
    { domain_suffix: SB_LOCAL_DOMAINS, server: "dns_local" },
  ];
  if (rulesMode === "full") {
    dnsRules.push({ domain: directRuleDomains, server: "dns_direct" });
    if (adblock) dnsRules.push({ rule_set: "geosite-ads", action: "reject" });
    dnsRules.push({ rule_set: "geosite-private", server: "dns_local" });
    dnsRules.push({ rule_set: "geosite-cn", server: "dns_direct" });
  } else {
    dnsRules.push({ domain_suffix: CLASH_CN_DOMAINS, server: "dns_direct" });
  }
  if (useTun) {
    dnsRules.push({ query_type: ["A"], server: "dns_fakeip", disable_cache: true });
  }

  const routeRules: Record<string, unknown>[] = [
    { action: "sniff" },
    { protocol: "dns", action: "hijack-dns" },
    { port: 53, action: "hijack-dns" },
    { port: 853, action: "reject" },
  ];
  if (rulesMode === "full") {
    routeRules.push({ domain: directRuleDomains, outbound: "direct" });
    if (adblock) routeRules.push({ rule_set: "geosite-ads", action: "reject" });
  }
  routeRules.push({ ip_is_private: true, outbound: "direct" });
  routeRules.push({ domain_suffix: SB_LOCAL_DOMAINS, outbound: "direct" });
  if (rulesMode === "full") {
    routeRules.push({ rule_set: ["geosite-private", "geoip-private"], outbound: "direct" });
    routeRules.push({ rule_set: "geosite-ai", outbound: "ai" });
    routeRules.push({ domain_suffix: CLASH_AI_DOMAINS, outbound: "ai" });
    routeRules.push({ rule_set: "geosite-geolocation-!cn", outbound: "proxy" });
    routeRules.push({ domain_suffix: CLASH_PROXY_DOMAINS, outbound: "proxy" });
    routeRules.push({ ip_cidr: SB_TELEGRAM_CIDRS, outbound: "proxy" });
    routeRules.push({ rule_set: ["geosite-cn", "geoip-cn"], outbound: "direct" });
  } else {
    routeRules.push({ domain_suffix: CLASH_AI_DOMAINS, outbound: "ai" });
    routeRules.push({ domain_suffix: CLASH_PROXY_DOMAINS, outbound: "proxy" });
    routeRules.push({ ip_cidr: SB_TELEGRAM_CIDRS, outbound: "proxy" });
    routeRules.push({ domain_suffix: CLASH_CN_DOMAINS, outbound: "direct" });
  }

  const ruleSet =
    rulesMode === "full"
      ? [
          ...(adblock
            ? [
                {
                  tag: "geosite-ads",
                  type: "remote",
                  format: "binary",
                  url: singboxRuleUrl(mirror, "geosite/category-ads-all.srs", opts.origin),
                  download_detour: "direct",
                  update_interval: "1d",
                },
              ]
            : []),
          {
            tag: "geosite-private",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geosite/private.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
          {
            tag: "geoip-private",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geoip/private.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
          {
            tag: "geosite-ai",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geosite/category-ai-!cn.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
          {
            tag: "geosite-geolocation-!cn",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geosite/geolocation-!cn.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
          {
            tag: "geosite-cn",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geosite/cn.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
          {
            tag: "geoip-cn",
            type: "remote",
            format: "binary",
            url: singboxRuleUrl(mirror, "geoip/cn.srs", opts.origin),
            download_detour: "direct",
            update_interval: "1d",
          },
        ]
      : undefined;

  const config = {
    log: { level: "info", timestamp: true },
    dns: {
      servers: dnsServers,
      rules: dnsRules,
      final: "dns_proxy",
      strategy: "ipv4_only",
      independent_cache: true,
    },
    inbounds,
    outbounds,
    route: {
      rules: routeRules,
      ...(ruleSet ? { rule_set: ruleSet } : {}),
      default_domain_resolver: "dns_direct",
      final: "proxy",
      auto_detect_interface: true,
    },
  };
  return JSON.stringify(config, null, 2);
}

/* ----------------------------- base64 ----------------------------- */

export function buildBase64(nodes: ProxyNode[]): string {
  return b64encode(nodes.map((n) => n.uri).join("\n"));
}
