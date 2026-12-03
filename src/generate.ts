import type { ProxyNode } from "./types";
import { b64encode } from "./parse";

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
        if (pl.clashOpts) p["plugin-opts"] = pl.clashOpts;
      }
    }
  } else if (node.type === "hysteria2") {
    p.password = node.password ?? "";
    if (node.obfs) {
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
  }

  // TLS：vmess/vless 用 servername + 显式 tls；其余协议（trojan/hysteria2/tuic/anytls）用 sni，TLS 隐含
  if (node.tls) {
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
  if (node.type !== "ss") {
    if (net === "ws" || net === "httpupgrade") {
      p.network = "ws";
      const ws: Record<string, unknown> = { path: node.wsPath || "/" };
      if (node.wsHost) ws.headers = { Host: node.wsHost };
      if (net === "httpupgrade") ws["v2ray-http-upgrade"] = true;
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

const CLASH_TEST_URL = "https://www.gstatic.com/generate_204";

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

export function buildClash(nodes: ProxyNode[]): string {
  const { names, proxies } = buildClashProxies(nodes);
  const rules = [
    ...CLASH_PRIVATE_RULES,
    ...CLASH_AI_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🤖 AI服务`),
    ...CLASH_PROXY_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🚀 节点选择`),
    ...CLASH_TELEGRAM_CIDRS,
    ...CLASH_CN_DOMAINS.map((d) => `DOMAIN-SUFFIX,${d},🎯 全球直连`),
    "GEOIP,LAN,🎯 全球直连,no-resolve",
    "GEOIP,CN,🎯 全球直连",
    "MATCH,🐟 漏网之鱼",
  ];

  const config = {
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    dns: {
      enable: true,
      listen: "127.0.0.1:1053",
      "enhanced-mode": "fake-ip",
      "fake-ip-range": "198.18.0.1/16",
      "fake-ip-filter": [
        "*.lan",
        "*.local",
        "localhost.ptlogin2.qq.com",
        "+.stun.*.*",
        "time.*.com",
        "ntp.*.com",
        "*.msftconnecttest.com",
        "*.msftncsi.com",
      ],
      "default-nameserver": ["223.5.5.5", "119.29.29.29"],
      "proxy-server-nameserver": ["223.5.5.5", "119.29.29.29"],
      nameserver: ["https://dns.alidns.com/dns-query", "https://doh.pub/dns-query"],
      fallback: ["https://1.1.1.1/dns-query", "https://dns.google/dns-query"],
      "fallback-filter": {
        geoip: true,
        "geoip-code": "CN",
        ipcidr: ["240.0.0.0/4"],
      },
    },
    proxies,
    "proxy-groups": [
      {
        name: "🚀 节点选择",
        type: "select",
        proxies: ["♻️ 自动选择", "🔯 故障转移", ...names, "DIRECT"],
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
        proxies: ["🚀 节点选择", "♻️ 自动选择", ...names, "DIRECT"],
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
    ],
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
    if (node.obfs) {
      out.obfs = { type: "salamander", password: node.obfsPassword || "" };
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
  }

  // TLS
  const needTls =
    Boolean(node.tls) ||
    node.type === "trojan" ||
    node.type === "hysteria2" ||
    node.type === "tuic" ||
    node.type === "anytls";
  if (needTls) {
    const tls: Record<string, unknown> = { enabled: true };
    const sni = node.sni || node.wsHost || node.server;
    if (sni) tls.server_name = sni;
    if (node.allowInsecure) tls.insecure = true;
    if (node.alpn?.length) tls.alpn = node.alpn;
    if (node.certPin) tls.certificate_public_key_sha256 = [node.certPin];
    if (node.fingerprint) tls.utls = { enabled: true, fingerprint: node.fingerprint };
    if (node.realityPublicKey) {
      tls.reality = {
        enabled: true,
        public_key: node.realityPublicKey,
        ...(node.realityShortId ? { short_id: node.realityShortId } : {}),
      };
      if (!tls.utls) tls.utls = { enabled: true, fingerprint: node.fingerprint || "chrome" };
    }
    out.tls = tls;
  }

  // 传输层
  const net = node.network || "tcp";
  if (node.type !== "ss") {
    if (net === "ws") {
      const tr: Record<string, unknown> = { type: "ws" };
      if (node.wsPath) tr.path = node.wsPath;
      if (node.wsHost) tr.headers = { Host: node.wsHost };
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

export function buildSingbox(nodes: ProxyNode[], opts: { tun?: boolean } = {}): string {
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
  if (opts.tun !== false) {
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

  const config = {
    log: { level: "info", timestamp: true },
    dns: {
      servers: [
        { tag: "dns_local", type: "local" },
        { tag: "dns_direct", type: "https", server: "223.5.5.5", path: "/dns-query" },
        { tag: "dns_proxy", type: "https", server: "1.1.1.1", path: "/dns-query", detour: "proxy" },
      ],
      rules: [
        { domain_suffix: [...SB_LOCAL_DOMAINS, ...CLASH_CN_DOMAINS], server: "dns_direct" },
      ],
      final: "dns_proxy",
      strategy: "prefer_ipv4",
      independent_cache: true,
    },
    inbounds,
    outbounds,
    route: {
      rules: [
        { action: "sniff" },
        { protocol: "dns", action: "hijack-dns" },
        { ip_is_private: true, outbound: "direct" },
        { domain_suffix: CLASH_AI_DOMAINS, outbound: "ai" },
        { domain_suffix: CLASH_PROXY_DOMAINS, outbound: "proxy" },
        { ip_cidr: SB_TELEGRAM_CIDRS, outbound: "proxy" },
        { domain_suffix: [...SB_LOCAL_DOMAINS, ...CLASH_CN_DOMAINS], outbound: "direct" },
      ],
      default_domain_resolver: "dns_local",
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
