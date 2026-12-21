import type { ProxyNode } from "../types";
import { detectNodeRegion, REGION_ORDER } from "../store";
import { dumpYaml, isPlainObject, parseSsPlugin, uniqueNames } from "./yaml";
import {
  CLASH_AI_DOMAINS,
  CLASH_CN_DOH,
  CLASH_CN_DOMAINS,
  CLASH_PRIVATE_RULES,
  CLASH_PROXY_DOH,
  CLASH_PROXY_DOMAINS,
  CLASH_TELEGRAM_CIDRS,
  CLASH_TEST_URL,
  clashRuleUrl,
  mirrorDirectDomains,
  type ClashOptions,
  type RulesMirror,
  type RulesMode,
} from "./rules";

function formatClashSpeed(raw: string): string {
  const s = raw.trim();
  return /^\d+$/.test(s) ? `${s} Mbps` : s;
}

function formatClashHopInterval(raw: string): number | string {
  const s = raw.trim().replace(/s$/i, "");
  return /^\d+$/.test(s) ? parseInt(s, 10) : raw.trim();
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

export function toClashProxy(node: ProxyNode, name: string): Record<string, unknown> {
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

export function buildClash(nodes: ProxyNode[], opts: ClashOptions = {}): string {
  const { names, proxies } = buildClashProxies(nodes);
  const rulesMode: RulesMode = opts.rules === "lite" ? "lite" : "full";
  const mirror: RulesMirror =
    opts.mirror === "ghfast" ? "ghfast" : opts.mirror === "self" && opts.origin ? "self" : "jsdelivr";
  const adblock = Boolean(opts.adblock);
  const useRegionGroups = opts.groups === "region";
  const customRules = Array.isArray(opts.customRules) ? opts.customRules : [];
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
          ...customRules,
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
          ...customRules,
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
