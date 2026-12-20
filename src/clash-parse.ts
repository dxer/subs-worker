import type { ProxyNode, ProxyType } from "./types";

function b64encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

function hashStr(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function truthy(v: unknown): boolean {
  return v === true || v === "true" || v === "1" || v === 1;
}

function toInt(v: unknown, def = 0): number {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : def;
}

function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

function parseAlpn(v: unknown): string[] | undefined {
  if (!v) return undefined;
  if (Array.isArray(v)) {
    const arr = v.map(String).map((s) => s.trim()).filter(Boolean);
    return arr.length ? arr : undefined;
  }
  const arr = String(v).split(",").map((s) => s.trim()).filter(Boolean);
  return arr.length ? arr : undefined;
}

/* ----------------------------- 轻量 YAML 解析（专用于 Clash proxies） ----------------------------- */

function stripComment(line: string): string {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i++;
      } else if (ch === quote) {
        if (quote === "'" && line[i + 1] === "'") i++;
        else quote = null;
      }
    } else {
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

class FlowParser {
  private s: string;
  private pos = 0;
  constructor(s: string) {
    this.s = s.trim();
  }
  private skipWs() {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) this.pos++;
  }
  parse(): unknown {
    this.skipWs();
    if (this.pos >= this.s.length) return undefined;
    const ch = this.s[this.pos];
    if (ch === "{") return this.parseObj();
    if (ch === "[") return this.parseArr();
    return this.parseScalar([",", "}", "]"]);
  }
  private parseObj(): Record<string, unknown> {
    this.pos++; // '{'
    const out: Record<string, unknown> = {};
    while (this.pos < this.s.length) {
      this.skipWs();
      if (this.s[this.pos] === "}") {
        this.pos++;
        return out;
      }
      const key = String(this.parseScalar([":", ",", "}"]) ?? "").trim();
      this.skipWs();
      if (this.s[this.pos] === ":") this.pos++;
      this.skipWs();
      const val = this.parse();
      if (key) out[key] = val;
      this.skipWs();
      if (this.s[this.pos] === ",") this.pos++;
    }
    return out;
  }
  private parseArr(): unknown[] {
    this.pos++; // '['
    const out: unknown[] = [];
    while (this.pos < this.s.length) {
      this.skipWs();
      if (this.s[this.pos] === "]") {
        this.pos++;
        return out;
      }
      out.push(this.parse());
      this.skipWs();
      if (this.s[this.pos] === ",") this.pos++;
    }
    return out;
  }
  private parseScalar(stops: string[]): unknown {
    this.skipWs();
    const ch = this.s[this.pos];
    if (ch === '"' || ch === "'") {
      const q = ch;
      this.pos++;
      let out = "";
      while (this.pos < this.s.length) {
        const c = this.s[this.pos];
        if (q === '"' && c === "\\") {
          this.pos++;
          const esc = this.s[this.pos] ?? "";
          if (esc === "n") out += "\n";
          else if (esc === "t") out += "\t";
          else out += esc;
          this.pos++;
          continue;
        }
        if (c === q) {
          if (q === "'" && this.s[this.pos + 1] === "'") {
            out += "'";
            this.pos += 2;
            continue;
          }
          this.pos++;
          break;
        }
        out += c;
        this.pos++;
      }
      return out;
    }
    let raw = "";
    while (this.pos < this.s.length && !stops.includes(this.s[this.pos])) {
      raw += this.s[this.pos++];
    }
    return parseScalarLiteral(raw.trim());
  }
}

function parseScalarLiteral(raw: string): unknown {
  if (raw === "" || raw === "~" || raw === "null") return "";
  if (raw === "true" || raw === "True" || raw === "TRUE") return true;
  if (raw === "false" || raw === "False" || raw === "FALSE") return false;
  if (/^-?\d+$/.test(raw)) {
    const n = Number(raw);
    if (Number.isSafeInteger(n)) return n;
  }
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return new FlowParser(raw).parse();
  }
  if (raw.startsWith("{") || raw.startsWith("[")) {
    return new FlowParser(raw).parse();
  }
  return raw;
}

function splitKeyValue(text: string): [string, string] | null {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else {
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === ":" && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
        const key = text.slice(0, i).trim().replace(/^["']|["']$/g, "");
        const val = text.slice(i + 1).trim();
        return [key, val];
      }
    }
  }
  return null;
}

interface Line {
  indent: number;
  text: string;
}

function parseBlockMapping(lines: Line[], start: number, minIndent: number): [Record<string, unknown>, number] {
  const obj: Record<string, unknown> = {};
  let i = start;
  while (i < lines.length) {
    const { indent, text } = lines[i];
    if (indent < minIndent) break;
    if (text.startsWith("-")) break;
    const kv = splitKeyValue(text);
    if (!kv) {
      i++;
      continue;
    }
    const [key, val] = kv;
    i++;
    if (val === "") {
      if (i < lines.length && lines[i].indent > indent) {
        if (lines[i].text.startsWith("- ") || lines[i].text === "-") {
          const [arr, next] = parseBlockList(lines, i, lines[i].indent);
          obj[key] = arr;
          i = next;
        } else {
          const [sub, next] = parseBlockMapping(lines, i, lines[i].indent);
          obj[key] = sub;
          i = next;
        }
      } else if (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith("-")) {
        const [arr, next] = parseBlockList(lines, i, indent);
        obj[key] = arr;
        i = next;
      } else {
        obj[key] = "";
      }
    } else {
      obj[key] = parseScalarLiteral(val);
    }
  }
  return [obj, i];
}

function parseBlockList(lines: Line[], start: number, listIndent: number): [unknown[], number] {
  const items: unknown[] = [];
  let i = start;
  while (i < lines.length) {
    const { indent, text } = lines[i];
    if (indent < listIndent) break;
    if (indent > listIndent && items.length === 0) break;
    if (!text.startsWith("-")) break;

    const rest = text.slice(1).trim();
    if (!rest) {
      i++;
      if (i < lines.length && lines[i].indent > indent) {
        const [sub, next] = parseBlockMapping(lines, i, lines[i].indent);
        items.push(sub);
        i = next;
      }
      continue;
    }
    if (rest.startsWith("{") || rest.startsWith("[")) {
      // 处理单行或多行 flow object
      let buf = rest;
      let j = i + 1;
      let depth = (buf.match(/[{[]/g) || []).length - (buf.match(/[}\]]/g) || []).length;
      while (depth > 0 && j < lines.length) {
        buf += " " + lines[j].text;
        depth += (lines[j].text.match(/[{[]/g) || []).length - (lines[j].text.match(/[}\]]/g) || []).length;
        j++;
      }
      items.push(new FlowParser(buf).parse());
      i = j;
      continue;
    }

    const kv = splitKeyValue(rest);
    if (kv) {
      const [k, v] = kv;
      const itemObj: Record<string, unknown> = {};
      const itemIndent = indent + 2;
      i++;
      if (v === "") {
        if (i < lines.length && lines[i].indent > itemIndent) {
          if (lines[i].text.startsWith("-")) {
            const [arr, next] = parseBlockList(lines, i, lines[i].indent);
            itemObj[k] = arr;
            i = next;
          } else {
            const [sub, next] = parseBlockMapping(lines, i, lines[i].indent);
            itemObj[k] = sub;
            i = next;
          }
        } else {
          itemObj[k] = "";
        }
      } else {
        itemObj[k] = parseScalarLiteral(v);
      }
      if (i < lines.length && lines[i].indent > indent && !lines[i].text.startsWith("-")) {
        const [restObj, next] = parseBlockMapping(lines, i, lines[i].indent);
        Object.assign(itemObj, restObj);
        i = next;
      }
      items.push(itemObj);
    } else {
      items.push(parseScalarLiteral(rest));
      i++;
    }
  }
  return [items, i];
}

function extractRawClashProxies(content: string): Record<string, unknown>[] {
  const trimmed = content.trim();
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as { proxies?: unknown };
      if (obj && Array.isArray(obj.proxies)) {
        return obj.proxies.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
      }
    } catch {
      /* continue as YAML */
    }
  }

  const lines: Line[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const noComment = stripComment(rawLine).replace(/\s+$/, "");
    if (!noComment.trim()) continue;
    const indent = noComment.length - noComment.trimStart().length;
    lines.push({ indent, text: noComment.trimStart() });
  }

  for (let i = 0; i < lines.length; i++) {
    const kv = splitKeyValue(lines[i].text);
    if (!kv || kv[0] !== "proxies") continue;
    const baseIndent = lines[i].indent;
    const val = kv[1];
    if (val.startsWith("[")) {
      const arr = new FlowParser(val).parse();
      return Array.isArray(arr)
        ? arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        : [];
    }
    if (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (next.indent >= baseIndent && (next.text.startsWith("-") || next.indent > baseIndent)) {
        const [arr] = parseBlockList(lines, i + 1, next.indent);
        return arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
      }
    }
  }
  return [];
}

/* ----------------------------- Clash Proxy -> ProxyNode ----------------------------- */

function buildSsPluginStr(pluginName: string, opts: Record<string, unknown> | undefined): string | undefined {
  if (!pluginName) return undefined;
  const o = opts || {};
  if (pluginName === "obfs" || pluginName === "obfs-local") {
    const parts = ["obfs-local", `obfs=${str(o.mode || "http")}`];
    if (o.host) parts.push(`obfs-host=${str(o.host)}`);
    return parts.join(";");
  }
  if (pluginName === "v2ray-plugin") {
    const parts = ["v2ray-plugin", `mode=${str(o.mode || "websocket")}`];
    if (o.host) parts.push(`host=${str(o.host)}`);
    if (o.path) parts.push(`path=${str(o.path)}`);
    if (truthy(o.tls)) parts.push("tls=true");
    return parts.join(";");
  }
  if (pluginName === "shadow-tls") {
    const parts = ["shadow-tls"];
    if (o.host) parts.push(`host=${str(o.host)}`);
    if (o.password) parts.push(`password=${str(o.password)}`);
    if (o.version !== undefined && o.version !== null && str(o.version)) {
      parts.push(`version=${str(o.version)}`);
    }
    return parts.join(";");
  }
  return pluginName;
}

function extractFirstPort(portSpec: string): number {
  const m = /(\d{1,5})/.exec(portSpec);
  const n = m ? parseInt(m[1], 10) : 0;
  return n > 0 && n <= 65535 ? n : 0;
}

function mapClashProxy(raw: Record<string, unknown>): ProxyNode | null {
  let rawType = str(raw.type).toLowerCase();
  if (rawType === "hy2") rawType = "hysteria2";
  if (rawType === "shadowsocks") rawType = "ss";
  if (rawType === "tt") rawType = "trusttunnel";
  const supported: ProxyType[] = [
    "vmess",
    "vless",
    "trojan",
    "ss",
    "hysteria2",
    "tuic",
    "anytls",
    "trusttunnel",
    "snell",
  ];
  if (!supported.includes(rawType as ProxyType)) return null;

  const type = rawType as ProxyType;
  const server = str(raw.server).trim();
  const portsField = type === "hysteria2" ? str(raw.ports || "").trim() || undefined : undefined;
  const port = toInt(raw.port, 0) || (portsField ? extractFirstPort(portsField) : 0);
  if (!server || port <= 0) return null;
  const name = str(raw.name).trim() || `${server}:${port}`;
  const hostFmt = formatHost(server);

  const network = str(raw.network || "tcp").toLowerCase();
  const wsOpts = (raw["ws-opts"] && typeof raw["ws-opts"] === "object"
    ? (raw["ws-opts"] as Record<string, unknown>)
    : undefined);
  const wsHeaders = (wsOpts?.headers && typeof wsOpts.headers === "object"
    ? (wsOpts.headers as Record<string, unknown>)
    : undefined);
  const grpcOpts = (raw["grpc-opts"] && typeof raw["grpc-opts"] === "object"
    ? (raw["grpc-opts"] as Record<string, unknown>)
    : undefined);
  const h2Opts = (raw["h2-opts"] && typeof raw["h2-opts"] === "object"
    ? (raw["h2-opts"] as Record<string, unknown>)
    : undefined);
  const xhttpOpts = (raw["xhttp-opts"] && typeof raw["xhttp-opts"] === "object"
    ? (raw["xhttp-opts"] as Record<string, unknown>)
    : undefined);
  const realityOpts = (raw["reality-opts"] && typeof raw["reality-opts"] === "object"
    ? (raw["reality-opts"] as Record<string, unknown>)
    : undefined);

  const isHttpUpgrade = network === "ws" && truthy(wsOpts?.["v2ray-http-upgrade"]);
  const isXhttp = network === "xhttp" || network === "splithttp";
  const finalNetwork = isHttpUpgrade ? "httpupgrade" : isXhttp ? "xhttp" : network;
  const wsPath = finalNetwork === "ws" || finalNetwork === "httpupgrade" ? str(wsOpts?.path || "/") : undefined;
  const wsHost =
    finalNetwork === "ws" || finalNetwork === "httpupgrade"
      ? str(wsHeaders?.Host || wsHeaders?.host || "") || undefined
      : undefined;
  const wsMaxEarlyData =
    finalNetwork === "ws" ? toInt(wsOpts?.["max-early-data"], 0) || undefined : undefined;
  const wsEarlyDataHeaderName =
    finalNetwork === "ws"
      ? str(wsOpts?.["early-data-header-name"] || "") ||
        (wsMaxEarlyData ? "Sec-WebSocket-Protocol" : undefined)
      : undefined;
  const grpcServiceName = network === "grpc" ? str(grpcOpts?.["grpc-service-name"] || "") || undefined : undefined;
  const httpPath = network === "h2" || network === "http" ? str(h2Opts?.path || "/") : undefined;
  const httpHost =
    network === "h2" || network === "http"
      ? (Array.isArray(h2Opts?.host) ? str(h2Opts?.host[0]) : str(h2Opts?.host)) || undefined
      : undefined;
  const xhttpPath = isXhttp ? str(xhttpOpts?.path || "/") : undefined;
  const xhttpHost = isXhttp ? str(xhttpOpts?.host || "") || undefined : undefined;
  const xhttpMode = isXhttp ? str(xhttpOpts?.mode || "") || undefined : undefined;
  let xhttpHeaders: Record<string, string> | undefined;
  let xhttpNoGrpcHeader: boolean | undefined;
  let xhttpExtra: string | undefined;
  if (isXhttp && xhttpOpts) {
    if (xhttpOpts.headers && typeof xhttpOpts.headers === "object" && !Array.isArray(xhttpOpts.headers)) {
      const hdrs: Record<string, string> = {};
      for (const [k, v] of Object.entries(xhttpOpts.headers as Record<string, unknown>)) {
        if (v !== undefined && v !== null) hdrs[k] = String(v);
      }
      if (Object.keys(hdrs).length > 0) xhttpHeaders = hdrs;
    }
    if (xhttpOpts["no-grpc-header"] !== undefined) {
      xhttpNoGrpcHeader = truthy(xhttpOpts["no-grpc-header"]);
    }
    const extraObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(xhttpOpts)) {
      if (k === "path" || k === "host" || k === "mode" || k === "headers" || k === "no-grpc-header") continue;
      extraObj[k] = v;
    }
    if (Object.keys(extraObj).length > 0) xhttpExtra = JSON.stringify(extraObj);
  }

  const alpn = parseAlpn(raw.alpn);
  const fingerprint = str(raw["client-fingerprint"] || raw.fingerprint || "") || undefined;
  const allowInsecure = truthy(raw["skip-cert-verify"]);
  const realityPublicKey = realityOpts ? str(realityOpts["public-key"]) || undefined : undefined;
  const realityShortId = realityOpts ? str(realityOpts["short-id"]) || undefined : undefined;

  if (type === "vmess") {
    const uuid = str(raw.uuid);
    const alterId = toInt(raw.alterId ?? raw["alter-id"], 0);
    const security = str(raw.cipher || "auto");
    const tls = truthy(raw.tls);
    const sni = str(raw.servername || raw.sni || "") || undefined;
    const jsonObj: Record<string, unknown> = {
      v: "2",
      ps: name,
      add: server,
      port: String(port),
      id: uuid,
      aid: String(alterId),
      scy: security,
      net: finalNetwork,
      type: "none",
      host: wsHost || httpHost || xhttpHost || "",
      path: wsPath || httpPath || xhttpPath || grpcServiceName || "",
      tls: tls ? "tls" : "",
    };
    if (wsMaxEarlyData) jsonObj.ed = wsMaxEarlyData;
    if (wsEarlyDataHeaderName) jsonObj.eh = wsEarlyDataHeaderName;
    if (xhttpMode) jsonObj.mode = xhttpMode;
    if (xhttpExtra) jsonObj.extra = xhttpExtra;
    if (sni) jsonObj.sni = sni;
    if (alpn?.length) jsonObj.alpn = alpn.join(",");
    if (fingerprint) jsonObj.fp = fingerprint;
    if (allowInsecure) jsonObj.allowInsecure = true;
    const uri = "vmess://" + b64encode(JSON.stringify(jsonObj));
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      uuid,
      alterId,
      security,
      network: finalNetwork,
      wsPath,
      wsHost,
      wsMaxEarlyData,
      wsEarlyDataHeaderName,
      grpcServiceName,
      httpPath,
      httpHost,
      xhttpPath,
      xhttpHost,
      xhttpMode,
      xhttpHeaders,
      xhttpNoGrpcHeader,
      xhttpExtra,
      tls,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
    };
  }

  if (type === "vless") {
    const uuid = str(raw.uuid);
    const flow = str(raw.flow) || undefined;
    const tls = truthy(raw.tls) || Boolean(realityPublicKey);
    const sni = str(raw.servername || raw.sni || "") || undefined;
    const qs = new URLSearchParams();
    qs.set("type", finalNetwork);
    if (realityPublicKey) {
      qs.set("security", "reality");
      qs.set("pbk", realityPublicKey);
      if (realityShortId) qs.set("sid", realityShortId);
    } else {
      qs.set("security", tls ? "tls" : "none");
    }
    if (flow) qs.set("flow", flow);
    if (sni) qs.set("sni", sni);
    if (fingerprint) qs.set("fp", fingerprint);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (allowInsecure) qs.set("allowInsecure", "1");
    if (wsPath) qs.set("path", wsPath);
    if (wsHost) qs.set("host", wsHost);
    if (wsMaxEarlyData) qs.set("ed", String(wsMaxEarlyData));
    if (wsEarlyDataHeaderName) qs.set("eh", wsEarlyDataHeaderName);
    if (grpcServiceName) qs.set("serviceName", grpcServiceName);
    if (httpPath) qs.set("path", httpPath);
    if (httpHost) qs.set("host", httpHost);
    if (xhttpPath) qs.set("path", xhttpPath);
    if (xhttpHost) qs.set("host", xhttpHost);
    if (xhttpMode) qs.set("mode", xhttpMode);
    if (xhttpExtra) qs.set("extra", xhttpExtra);
    const uri = `vless://${encodeURIComponent(uuid)}@${hostFmt}:${port}?${qs.toString()}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      uuid,
      flow,
      network: finalNetwork,
      wsPath,
      wsHost,
      wsMaxEarlyData,
      wsEarlyDataHeaderName,
      grpcServiceName,
      httpPath,
      httpHost,
      xhttpPath,
      xhttpHost,
      xhttpMode,
      xhttpHeaders,
      xhttpNoGrpcHeader,
      xhttpExtra,
      tls,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
      realityPublicKey,
      realityShortId,
    };
  }

  if (type === "trojan") {
    const password = str(raw.password);
    const sni = str(raw.sni || raw.servername || "") || undefined;
    const qs = new URLSearchParams();
    if (network && network !== "tcp") qs.set("type", network);
    if (sni) qs.set("sni", sni);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (fingerprint) qs.set("fp", fingerprint);
    if (allowInsecure) qs.set("allowInsecure", "1");
    if (wsPath) qs.set("path", wsPath);
    if (wsHost) qs.set("host", wsHost);
    if (wsMaxEarlyData) qs.set("ed", String(wsMaxEarlyData));
    if (wsEarlyDataHeaderName) qs.set("eh", wsEarlyDataHeaderName);
    if (grpcServiceName) qs.set("serviceName", grpcServiceName);
    const qStr = qs.toString();
    const uri = `trojan://${encodeURIComponent(password)}@${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      password,
      network: finalNetwork,
      wsPath,
      wsHost,
      wsMaxEarlyData,
      wsEarlyDataHeaderName,
      grpcServiceName,
      tls: true,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
    };
  }

  if (type === "ss") {
    const method = str(raw.cipher);
    const password = str(raw.password);
    const plugin = buildSsPluginStr(
      str(raw.plugin),
      raw["plugin-opts"] && typeof raw["plugin-opts"] === "object"
        ? (raw["plugin-opts"] as Record<string, unknown>)
        : undefined
    );
    const cred = b64encode(`${method}:${password}`);
    const q = plugin ? `?plugin=${encodeURIComponent(plugin)}` : "";
    const uri = `ss://${cred}@${hostFmt}:${port}${q}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      method,
      password,
      network: "tcp",
      plugin,
    };
  }

  if (type === "hysteria2") {
    const password = str(raw.password);
    const sni = str(raw.sni || "") || undefined;
    const obfs = str(raw.obfs || "") || undefined;
    const obfsPassword = str(raw["obfs-password"] || "") || undefined;
    const up = str(raw.up || "") || undefined;
    const down = str(raw.down || "") || undefined;
    const certPin = str(raw.fingerprint || "") || undefined;
    const hopInterval = str(raw["hop-interval"] ?? "").trim() || undefined;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (obfs) qs.set("obfs", obfs);
    if (obfsPassword) qs.set("obfs-password", obfsPassword);
    if (up) qs.set("up", up.replace(/\s+/g, ""));
    if (down) qs.set("down", down.replace(/\s+/g, ""));
    if (certPin) qs.set("pinSHA256", certPin);
    if (portsField) qs.set("mport", portsField);
    if (hopInterval) qs.set("hop-interval", hopInterval);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (allowInsecure) qs.set("insecure", "1");
    const qStr = qs.toString();
    const uri = `hysteria2://${encodeURIComponent(password)}@${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      password,
      tls: true,
      sni,
      alpn,
      allowInsecure,
      obfs,
      obfsPassword,
      up,
      down,
      certPin,
      ports: portsField,
      hopInterval,
    };
  }

  if (type === "tuic") {
    const uuid = str(raw.uuid);
    const password = str(raw.password);
    const sni = str(raw.sni || "") || undefined;
    const congestionControl = str(raw["congestion-controller"] || "") || undefined;
    const udpRelayMode = str(raw["udp-relay-mode"] || "") || undefined;
    const disableSni = truthy(raw["disable-sni"]);
    const reduceRtt = truthy(raw["reduce-rtt"]);
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (congestionControl) qs.set("congestion_control", congestionControl);
    if (udpRelayMode) qs.set("udp_relay_mode", udpRelayMode);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (disableSni) qs.set("disable_sni", "1");
    if (reduceRtt) qs.set("reduce_rtt", "1");
    if (allowInsecure) qs.set("allow_insecure", "1");
    const qStr = qs.toString();
    const uri = `tuic://${encodeURIComponent(uuid)}:${encodeURIComponent(password)}@${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      uuid,
      password,
      tls: true,
      sni,
      alpn,
      allowInsecure,
      congestionControl,
      udpRelayMode,
      disableSni,
      reduceRtt,
    };
  }

  if (type === "trusttunnel") {
    const username = str(raw.username || "") || undefined;
    const password = str(raw.password || "") || undefined;
    const sni = str(raw.sni || raw.servername || "") || undefined;
    const quic = truthy(raw.quic);
    const congestionControl = str(raw["congestion-controller"] || "") || undefined;
    const bbrProfile = str(raw["bbr-profile"] || "") || undefined;
    const maxConnections = toInt(raw["max-connections"], 0) || undefined;
    const minStreams = toInt(raw["min-streams"], 0) || undefined;
    const maxStreams = toInt(raw["max-streams"], 0) || undefined;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (fingerprint) qs.set("fp", fingerprint);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (allowInsecure) qs.set("insecure", "1");
    if (quic) qs.set("quic", "1");
    if (congestionControl) qs.set("congestion_control", congestionControl);
    if (bbrProfile) qs.set("bbr_profile", bbrProfile);
    if (maxConnections) qs.set("max_connections", String(maxConnections));
    if (minStreams) qs.set("min_streams", String(minStreams));
    if (maxStreams) qs.set("max_streams", String(maxStreams));
    const userInfo =
      username || password
        ? `${encodeURIComponent(username || "")}:${encodeURIComponent(password || "")}@`
        : "";
    const qStr = qs.toString();
    const uri = `trusttunnel://${userInfo}${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      username,
      password,
      tls: true,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
      quic: quic || undefined,
      congestionControl,
      bbrProfile,
      maxConnections,
      minStreams,
      maxStreams,
    };
  }

  if (type === "snell") {
    const psk = str(raw.psk || "");
    const snellVersion = raw.version !== undefined ? toInt(raw.version, 0) || undefined : undefined;
    const reuse = raw.reuse !== undefined ? truthy(raw.reuse) : undefined;
    const obfsOpts =
      raw["obfs-opts"] && typeof raw["obfs-opts"] === "object"
        ? (raw["obfs-opts"] as Record<string, unknown>)
        : undefined;
    const snellObfsMode = obfsOpts ? str(obfsOpts.mode || "") || undefined : undefined;
    const snellObfsHost = obfsOpts ? str(obfsOpts.host || "") || undefined : undefined;
    const snellObfsPassword = obfsOpts ? str(obfsOpts.password || "") || undefined : undefined;
    const snellObfsVersion =
      obfsOpts && obfsOpts.version !== undefined ? toInt(obfsOpts.version, 0) || undefined : undefined;
    const snellObfsAlpn = obfsOpts ? parseAlpn(obfsOpts.alpn) : undefined;
    const snellMode = str(raw.mode || "") || undefined;
    const qs = new URLSearchParams();
    if (snellVersion) qs.set("version", String(snellVersion));
    if (reuse !== undefined) qs.set("reuse", reuse ? "1" : "0");
    if (snellObfsMode) qs.set("obfs", snellObfsMode);
    if (snellObfsHost) qs.set("obfs-host", snellObfsHost);
    if (snellObfsPassword) qs.set("obfs-password", snellObfsPassword);
    if (snellObfsVersion) qs.set("obfs-version", String(snellObfsVersion));
    if (snellObfsAlpn?.length) qs.set("obfs-alpn", snellObfsAlpn.join(","));
    if (snellMode) qs.set("mode", snellMode);
    if (fingerprint) qs.set("fp", fingerprint);
    const qStr = qs.toString();
    const uri = `snell://${encodeURIComponent(psk)}@${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type,
      name,
      uri,
      server,
      port,
      psk,
      snellVersion,
      reuse,
      snellObfsMode,
      snellObfsHost,
      snellObfsPassword,
      snellObfsVersion,
      snellObfsAlpn,
      snellMode,
      fingerprint,
    };
  }

  // anytls
  const password = str(raw.password);
  const sni = str(raw.sni || "") || undefined;
  const qs = new URLSearchParams();
  if (sni) qs.set("sni", sni);
  if (fingerprint) qs.set("fp", fingerprint);
  if (alpn?.length) qs.set("alpn", alpn.join(","));
  if (allowInsecure) qs.set("insecure", "1");
  const qStr = qs.toString();
  const uri = `anytls://${encodeURIComponent(password)}@${hostFmt}:${port}${qStr ? "?" + qStr : ""}#${encodeURIComponent(name)}`;
  return {
    id: hashStr(uri),
    type: "anytls",
    name,
    uri,
    server,
    port,
    password,
    tls: true,
    sni,
    alpn,
    fingerprint,
    allowInsecure,
  };
}

export function looksLikeClashYaml(content: string): boolean {
  const t = content.trim();
  if (!t) return false;
  if (t.startsWith("{")) return /"proxies"\s*:/.test(t);
  return /^\s*proxies\s*:/m.test(t);
}

export function parseClashYaml(content: string): { nodes: ProxyNode[]; errors: string[] } {
  const rawProxies = extractRawClashProxies(content);
  const nodes: ProxyNode[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawProxies) {
    try {
      const node = mapClashProxy(raw);
      if (node && !seen.has(node.uri)) {
        seen.add(node.uri);
        nodes.push(node);
      } else if (!node) {
        errors.push(`跳过不支持的节点: ${str(raw.name || raw.type || "unknown")}`);
      }
    } catch (e) {
      errors.push(`${str(raw.name || "proxy")}: ${(e as Error).message}`);
    }
  }
  return { nodes, errors };
}
