// homeport · Clash Verge Rev / Mihomo Party / Sparkle JavaScript 覆写
//
// 三类流量：
//   - AI 服务与 Google 服务走 AI与Google 家宽
//   - 国内网站、局域网走 国内直连
//   - 其他网站走 Proxy
//
// 参考 global_script.js 补齐：
//   - TUN 排除私有网段，避免 aTrust / 公司 VPN 被 TUN 接管
//   - AI / Google 使用境外 DNS，国内域名使用国内 DNS
//   - TCP 并发、连接保活、HTTP/TLS/QUIC sniffer
//   - SSH、RDP、远程控制端口直连
//
// 家宽链路：本机 → Proxy 中选择的机场节点 → 🏠住宅出口-勿选 → 目标站点。
// 订阅只提供 proxy-providers、没有内联 proxies 时，Proxy 会通过 use 绑定 provider。
// 固定直连住宅代理：把 FORCE_RELAY 改成 "DIRECT"；固定某个节点：填写节点名。
//
// Sparkle 如果开启了「控制 DNS / 控制 TUN / 控制 Sniffer」，以应用设置为准；
// 关闭对应接管后，本脚本里的 TUN / DNS / Sniffer 配置才会生效。
//

const HOME = {
  server: "p.webshare.io",
  port: 80,
  username: "",
  password: "",
};

const EXIT = "🏠住宅出口-勿选";
const HOME_GROUP = "AI与Google";
const PROXY_GROUP = "Proxy";
const DIRECT_GROUP = "国内直连";
const FORCE_RELAY = ""; // 留空 = 走 Proxy；填 "DIRECT" 或节点名 = 固定跳板

// 广告拦截用 REJECT 规则实现，不新增代理组；不需要时设为 false。
const ENABLE_ADS = true;

// TUN 排除的私有网段。198.18.0.0/16 是 fake-ip 段，不能排除。
const PRIVATE_CIDRS = [
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "FC00::/7",
  "FE80::/10",
  "::1/128",
];

const CHINA_DNS = ["https://doh.pub/dns-query", "https://dns.alidns.com/dns-query"];
const CHINA_IP_DNS = ["223.5.5.5", "119.29.29.29"];
const FOREIGN_DNS = ["https://dns.google/dns-query", "https://dns.adguard-dns.com/dns-query"];

const DEFAULT_FAKE_IP_FILTER = [
  "geosite:private",
  "geosite:cn",
  "geosite:steam@cn",
  "geosite:category-games@cn",
  "geosite:category-game-platforms-download@cn",
  "geosite:apple@cn",
  "geosite:microsoft@cn",
  "+.lan",
  "+.local",
  "time.*.com",
  "ntp.*.com",
  "+.market.xiaomi.com",
];

const PROXY_INFO_NAME_PATTERNS = [
  /^剩余流量/,
  /^距离下次重置/,
  /^套餐到期/,
  /^到期时间/,
  /^过期时间/,
  /^永久官网/,
  /^官网[:：]/,
];

// 只填规则本体，例如 "DOMAIN-SUFFIX,example.com"，不要带策略。
const extraWhitelistRules = [];

function uniqueNames(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function ensureList(value, fallback) {
  return Array.isArray(value) && value.length > 0 ? value : fallback;
}

function getProxyNames(config) {
  if (!Array.isArray(config.proxies)) return [];

  return uniqueNames(
    config.proxies
      .map((proxy) => proxy?.name)
      .filter(
        (name) =>
          name !== EXIT &&
          name !== HOME_GROUP &&
          name !== PROXY_GROUP &&
          name !== DIRECT_GROUP &&
          name !== "DIRECT" &&
          name !== "REJECT" &&
          name !== "REJECT-DROP" &&
          !PROXY_INFO_NAME_PATTERNS.some((pattern) => pattern.test(name))
      )
  );
}

function getProviderNames(config) {
  const providers = config["proxy-providers"];
  if (!providers || typeof providers !== "object" || Array.isArray(providers)) return [];
  return Object.keys(providers);
}

function createProxyGroup(config) {
  const proxyNames = getProxyNames(config);
  const providerNames = getProviderNames(config);

  if (proxyNames.length === 0 && providerNames.length === 0) {
    throw new Error("配置文件中未找到任何代理节点或 proxy-providers");
  }

  const group = {
    name: PROXY_GROUP,
    type: "select",
  };

  if (proxyNames.length > 0) group.proxies = proxyNames;
  if (providerNames.length > 0) group.use = providerNames;

  return group;
}

function hardenConfig(config) {
  config["tcp-concurrent"] = true;
  config["unified-delay"] = true;
  config["keep-alive-interval"] = 1800;

  // 私有网段不进 TUN，交给系统路由，避免 aTrust/公司 VPN 的流量被 mihomo 代连。
  if (config.tun && typeof config.tun === "object" && !Array.isArray(config.tun)) {
    const tun = config.tun;
    config.tun = {
      ...tun,
      "auto-route": true,
      "auto-detect-interface": true,
      "route-exclude-address": uniqueNames([...(tun["route-exclude-address"] || []), ...PRIVATE_CIDRS]),
      "dns-hijack": uniqueNames([...(tun["dns-hijack"] || []), "any:53", "tcp://any:53"]),
    };
  }

  // 关闭 Sparkle 的 DNS 接管后，订阅里可能没有 dns 段，这里需要能独立生成完整配置。
  if (!config.dns || typeof config.dns !== "object" || Array.isArray(config.dns)) {
    config.dns = {};
  }
  {
    const dns = config.dns;
    dns.enable = dns.enable !== false;
    dns["respect-rules"] = true;
    // 住宅 socks5 出口只有 IPv4，返回 AAAA 会让 Chrome/Go 程序优先走 IPv6 后握手失败。
    dns.ipv6 = false;
    dns["enhanced-mode"] = dns["enhanced-mode"] || "fake-ip";
    // aTrust 把 198.18.0.0/16 当作虚拟 IP 段，会先把这些连接劫持到本机再中止；
    // fake-ip 必须避开该段，否则走 TUN 直连的程序（Antigravity 等）会报 10053。
    dns["fake-ip-range"] = "198.19.0.1/16";
    dns["fake-ip-filter-mode"] = dns["fake-ip-filter-mode"] || "whitelist";
    dns["fake-ip-filter"] = ensureList(dns["fake-ip-filter"], DEFAULT_FAKE_IP_FILTER);
    dns["default-nameserver"] = ensureList(dns["default-nameserver"], CHINA_IP_DNS);
    dns["nameserver"] = ensureList(dns["nameserver"], CHINA_DNS);
    dns["direct-nameserver"] = ensureList(dns["direct-nameserver"], CHINA_IP_DNS);
    dns["proxy-server-nameserver"] = ensureList(dns["proxy-server-nameserver"], CHINA_DNS);
    dns["nameserver-policy"] = {
      ...(dns["nameserver-policy"] || {}),
      "geosite:private": "system",
      // AI/Google 走境外 DoH，避免国内 DNS 的 ECS 泄漏把搜索结果定位到国内。
      "geosite:google,jetbrains-ai,category-ai-!cn,category-ai-chat-!cn": FOREIGN_DNS,
    };
    config.dns = dns;
  }

  if (config.sniffer && typeof config.sniffer === "object" && !Array.isArray(config.sniffer)) {
    const sniffer = config.sniffer;
    config.sniffer = {
      ...sniffer,
      enable: sniffer.enable !== false,
      "parse-pure-ip": true,
      "force-dns-mapping": true,
      "override-destination": true,
      "skip-src-address": uniqueNames([...(sniffer["skip-src-address"] || []), ...PRIVATE_CIDRS]),
      sniff: {
        ...((sniffer.sniff && typeof sniffer.sniff === "object" && sniffer.sniff) || {}),
        HTTP: { ports: [80, "8080-8880"], "override-destination": true },
        TLS: { ports: [443, 8443], "override-destination": true },
        QUIC: { ports: [443, 8443], "override-destination": true },
      },
    };
  }
}

function main(config, profileName) {
  if (!config || typeof config !== "object") {
    throw new Error("配置对象为空");
  }

  config.proxies = Array.isArray(config.proxies) ? config.proxies.filter((proxy) => proxy?.name !== EXIT) : [];
  const proxyGroup = createProxyGroup(config);
  const relay = FORCE_RELAY || PROXY_GROUP;

  config.proxies.push({
    name: EXIT,
    type: "socks5",
    ...HOME,
    "dialer-proxy": relay,
  });

  hardenConfig(config);

  const rules = [
    "IP-CIDR6,2607:6bc0::/48,REJECT,no-resolve",
    "IP-CIDR6,2607:6bc0:11::/48,REJECT,no-resolve",
    // 远程连接端口优先直连，避免 SSH/RDP/远控被代理打断。
    `DST-PORT,22,${DIRECT_GROUP}`,
    `DST-PORT,3389,${DIRECT_GROUP}`,
    `DST-PORT,5938,${DIRECT_GROUP}`,
    `DST-PORT,7070,${DIRECT_GROUP}`,
    `DST-PORT,19966,${DIRECT_GROUP}`,
    `DST-PORT,21114-21119,${DIRECT_GROUP}`,
    `DST-PORT,4118,${DIRECT_GROUP}`,
    `DST-PORT,7654,${DIRECT_GROUP}`,
    `DST-PORT,9118,${DIRECT_GROUP}`,
    `DST-PORT,50000-50100,${DIRECT_GROUP}`,
    `DST-PORT,5353,${DIRECT_GROUP}`,
    ...extraWhitelistRules
      .filter((rule) => typeof rule === "string" && rule.trim())
      .map((rule) => `${rule.trim()},${DIRECT_GROUP}`),
    ...(ENABLE_ADS ? ["GEOSITE,category-ads-all,REJECT"] : []),
    `GEOSITE,jetbrains-ai,${HOME_GROUP}`,
    `GEOSITE,category-ai-!cn,${HOME_GROUP}`,
    `GEOSITE,category-ai-chat-!cn,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,meta.ai,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,meta.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,openai.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,chatgpt.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,oaistatic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,oaiusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,sora.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,anthropic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claude.ai,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claude.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,clau.de,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claudeusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claudemcpcontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,modelcontextprotocol.io,${HOME_GROUP}`,
    `DOMAIN-KEYWORD,anthropic,${HOME_GROUP}`,
    `DOMAIN-KEYWORD,claude,${HOME_GROUP}`,
    `IP-CIDR,160.79.104.0/21,${HOME_GROUP},no-resolve`,
    `IP-ASN,399358,${HOME_GROUP},no-resolve`,
    `GEOSITE,google,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,google.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,googleapis.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,gstatic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,googleusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,gmail.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,recaptcha.net,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,hcaptcha.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,challenges.cloudflare.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripe.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripe.network,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripecdn.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,withpersona.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,siftscience.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,segment.io,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,intercom.io,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,intercomcdn.com,${HOME_GROUP}`,
    `GEOSITE,private,${DIRECT_GROUP}`,
    `GEOIP,private,${DIRECT_GROUP},no-resolve`,
    `GEOSITE,category-collaborate-cn,${DIRECT_GROUP}`,
    `GEOSITE,category-remote-control,${DIRECT_GROUP}`,
    `GEOSITE,apple@cn,${DIRECT_GROUP}`,
    `GEOSITE,microsoft@cn,${DIRECT_GROUP}`,
    `GEOSITE,steam@cn,${DIRECT_GROUP}`,
    `GEOSITE,category-games@cn,${DIRECT_GROUP}`,
    `GEOSITE,category-game-platforms-download@cn,${DIRECT_GROUP}`,
    `GEOSITE,cn,${DIRECT_GROUP}`,
    `GEOIP,CN,${DIRECT_GROUP},no-resolve`,
    `MATCH,${PROXY_GROUP}`,
  ];

  config.mode = "rule";
  config["proxy-groups"] = [
    proxyGroup,
    {
      name: HOME_GROUP,
      type: "select",
      proxies: [EXIT],
    },
    {
      name: DIRECT_GROUP,
      type: "select",
      proxies: ["DIRECT"],
    },
  ];
  delete config["rule-providers"];
  config.rules = rules;
  return config;
}
