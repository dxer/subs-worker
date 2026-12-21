import type { ProxyNode } from "../types";

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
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

export function uniqueNames(nodes: ProxyNode[]): string[] {
  const used = new Map<string, number>();
  return nodes.map((n, i) => {
    const base = (n.name && n.name.trim()) || `${n.type}-${i + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

export function parseSsPlugin(raw: string): {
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
