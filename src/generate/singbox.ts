import type { ProxyNode } from "../types";
import { convertCustomRuleToSingbox } from "../node-transforms";
import { parseSsPlugin, uniqueNames } from "./yaml";
import {
  CLASH_AI_DOMAINS,
  CLASH_CN_DOMAINS,
  CLASH_PROXY_DOMAINS,
  CLASH_TEST_URL,
  mirrorDirectDomains,
  SB_LOCAL_DOMAINS,
  SB_TELEGRAM_CIDRS,
  singboxRuleUrl,
  type RulesMirror,
  type RulesMode,
  type SingboxOptions,
} from "./rules";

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

export function toSingboxOutbound(node: ProxyNode, tag: string): Record<string, unknown> {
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
    if (node.certPin && /^[A-Za-z0-9+/]{43}=$/.test(node.certPin.trim())) {
      tls.certificate_public_key_sha256 = [node.certPin.trim()];
    }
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

export function buildSingboxOutbounds(nodes: ProxyNode[]): string {
  const names = uniqueNames(nodes);
  const outbounds = nodes.map((n, i) => toSingboxOutbound(n, names[i]));
  return JSON.stringify({ outbounds }, null, 2);
}

export function buildSingbox(nodes: ProxyNode[], opts: SingboxOptions = {}): string {
  const rulesMode: RulesMode = opts.rules === "lite" ? "lite" : "full";
  const mirror: RulesMirror =
    opts.mirror === "ghfast" ? "ghfast" : opts.mirror === "self" && opts.origin ? "self" : "jsdelivr";
  const useTun = opts.tun !== false;
  const adblock = Boolean(opts.adblock);
  const customSbRules = (Array.isArray(opts.customRules) ? opts.customRules : [])
    .map(convertCustomRuleToSingbox)
    .filter((r): r is Record<string, unknown> => r !== null);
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
    routeRules.push(...customSbRules);
    routeRules.push({ rule_set: "geosite-ai", outbound: "ai" });
    routeRules.push({ domain_suffix: CLASH_AI_DOMAINS, outbound: "ai" });
    routeRules.push({ rule_set: "geosite-geolocation-!cn", outbound: "proxy" });
    routeRules.push({ domain_suffix: CLASH_PROXY_DOMAINS, outbound: "proxy" });
    routeRules.push({ ip_cidr: SB_TELEGRAM_CIDRS, outbound: "proxy" });
    routeRules.push({ rule_set: ["geosite-cn", "geoip-cn"], outbound: "direct" });
  } else {
    routeRules.push(...customSbRules);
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
