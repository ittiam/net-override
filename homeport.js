// homeport · Clash Verge Rev / Mihomo Party / Sparkle JavaScript 覆写
//
// 三类流量：
//   - AI 服务与 Google 服务走 AI与Google 家宽（默认美国，可切日本/新加坡）
//   - 国内网站、局域网走 国内直连
//   - 其他网站走 Proxy
//
// 家宽链路：本机 → AI-US / AI-JP / AI-SG（按地区自动测速）→ 🏠住宅-美国/日本/新加坡 → 目标站点。
// 在 AI与Google 里直接选 住宅-美国 / 住宅-日本 / 住宅-新加坡 即可切换中转地区，
// 选 Proxy 则跳过住宅代理直接用机场（住宅额度用完或故障时的逃生口）。
//
// 关于地区匹配的边界：
//   - mihomo 无法探测机场节点的真实落地区域，只能按节点名匹配（美国/US、日本/JP、新加坡/SG…）。
//     订阅把美国节点起名成 "US-01"、"🇺🇸 洛杉矶" 都能识别，起名成 "Node-07" 则识别不到。
//   - 目标站看到的是住宅代理（webshare）的出口 IP，机场节点国家只影响中转延迟和链路质量。
//     想确认最终落到哪，打开 https://chat.openai.com/cdn-cgi/trace 看 loc 字段。
//   - webshare 的出口国家要单独确认；如果住宅 IP 是美国的，选中转日本只会多绕一跳，
//     不会把 loc 变成 JP。
//
// 参考 global_script.js 补齐：
//   - TUN 排除私有网段，避免 aTrust / 公司 VPN 被 TUN 接管
//   - AI / Google 使用境外 DNS，国内域名使用国内 DNS
//   - TCP 并发、连接保活、HTTP/TLS/QUIC sniffer
//   - SSH、RDP、远程控制端口直连
//
// 订阅只提供 proxy-providers、没有内联 proxies 时，Proxy 会通过 use 绑定 provider，
// AI-US / AI-JP / AI-SG 同样用 use + filter 只挑对应地区的节点。
//
// Sparkle 如果开启了「控制 DNS / 控制 TUN / 控制 Sniffer」，以应用设置为准；
// 关闭对应接管后，本脚本里的 TUN / DNS / Sniffer 配置才会生效。
//

const HOME = {
  server: "p.webshare.io",
  // webshare 的 HTTP 代理一般是 80，SOCKS5 一般是 1080，type 和端口必须匹配。
  port: 80,
  type: "socks5",
  username: "",
  password: "",
};

const EXIT_PREFIX = "🏠住宅-";
const HOME_GROUP = "AI与Google";
const PROXY_GROUP = "Proxy";
const DIRECT_GROUP = "国内直连";
const FORCE_RELAY = ""; // 留空 = 按地区自动测速；填 "DIRECT" 或节点名 = 固定跳板，不再分地区

// 地区中转组：每个地区一个 url-test 组，家宽出口各挂一个，切换地区只改 AI与Google 的选择。
const US_RELAY_GROUP = "AI-US";
const JP_RELAY_GROUP = "AI-JP";
const SG_RELAY_GROUP = "AI-SG";
const GROUP_ICON_US =
  "https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/United_States.png";
const GROUP_ICON_JP = "https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Japan.png";
const GROUP_ICON_SG = "https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Singapore.png";

// mihomo 的 filter 走 regexp2（.NET 语法），(?i) 可放在开头；
// 内联节点由 JS 自己匹配，所以这里不带 (?i)，由 new RegExp 传 flag。
const US_NAME_PATTERN =
  "(?:^|[^a-z])(?:usa?|united\\s*states|america|美国|美國|🇺🇸|洛杉矶|洛城|圣何塞|聖荷西|硅谷|矽谷|西雅图|西雅圖|纽约|紐約|芝加哥|达拉斯|達拉斯|亚特兰大|亞特蘭大|迈阿密|邁阿密|凤凰城|鳳凰城|波特兰|波特蘭|拉斯维加斯|拉斯維加斯|圣地亚哥|聖地牙哥|圣克拉拉|阿什本|ashburn|los\\s*angeles|san\\s*jose|seattle|new\\s*york|chicago|dallas|miami|atlanta|phoenix|portland|las\\s*vegas|san\\s*diego|santa\\s*clara|silicon\\s*valley)";
const US_NAME_RE = new RegExp(US_NAME_PATTERN, "i");

const JP_NAME_PATTERN =
  "(?:^|[^a-z])(?:jpn?\\d*|japan|日本|🇯🇵|东京|東京|大阪|名古屋|福冈|福岡|札幌|埼玉|神户|神戶|横滨|橫濱|tokyo|osaka|nagoya|fukuoka|sapporo|yokohama)";
const JP_NAME_RE = new RegExp(JP_NAME_PATTERN, "i");

const SG_NAME_PATTERN =
  "(?:^|[^a-z])(?:sgp?\\d*|singapore|新加坡|狮城|獅城|🇸🇬)";
const SG_NAME_RE = new RegExp(SG_NAME_PATTERN, "i");

const REGIONS = [
  { label: "美国", group: US_RELAY_GROUP, exit: `${EXIT_PREFIX}美国`, icon: GROUP_ICON_US, filter: US_NAME_PATTERN, re: US_NAME_RE },
  { label: "日本", group: JP_RELAY_GROUP, exit: `${EXIT_PREFIX}日本`, icon: GROUP_ICON_JP, filter: JP_NAME_PATTERN, re: JP_NAME_RE },
  { label: "新加坡", group: SG_RELAY_GROUP, exit: `${EXIT_PREFIX}新加坡`, icon: GROUP_ICON_SG, filter: SG_NAME_PATTERN, re: SG_NAME_RE },
];

// YouTube 走住宅代理会很吃带宽和并发，默认改走机场节点（第一个可用地区）。
// 想让它跟随家宽选择（带宽换地区一致性）就设 false。
const YOUTUBE_VIA_AIRPORT = true;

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
  /^剩余/,
  /^流量[:：]/,
  /^距离下次重置/,
  /^套餐/,
  /^到期/,
  /^过期/,
  /^永久官网/,
  /^官网[:：]/,
  /^官方/,
];

// 只填规则本体，例如 "DOMAIN-SUFFIX,example.com"，不要带策略。
const extraWhitelistRules = [];

function uniqueNames(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function ensureList(value, fallback) {
  return Array.isArray(value) && value.length > 0 ? value : fallback;
}

function warn(message) {
  // 不同宿主的 JS 沙箱不一定注入 console，缺了也不能让配置生成失败。
  if (typeof console !== "undefined" && typeof console.warn === "function") console.warn(message);
}

// 订阅的 dns.nameserver-policy 可能写成 "rule-set:ls-private": system。
// 本脚本会删掉 rule-providers（规则已换成 GEOSITE），这类键留着会让内核直接报
// "not found rule-set: xxx" 启动失败，客户端表现为一个节点都没有。
function stripRuleSetPolicy(policy) {
  const result = {};
  for (const [key, value] of Object.entries(policy || {})) {
    if (key.split(",").some((part) => part.trim().startsWith("rule-set:"))) continue;
    result[key] = value;
  }
  return result;
}

function isInfoNode(name) {
  return typeof name === "string" && PROXY_INFO_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

const RESERVED_NAMES = new Set([
  HOME_GROUP,
  PROXY_GROUP,
  DIRECT_GROUP,
  "DIRECT",
  "REJECT",
  "REJECT-DROP",
  "COMPATIBLE",
  "PASS",
  ...REGIONS.map((region) => region.group),
]);

function getProxyNames(config) {
  if (!Array.isArray(config.proxies)) return [];

  return uniqueNames(
    config.proxies
      .map((proxy) => proxy?.name)
      .filter(
        (name) =>
          typeof name === "string" &&
          !name.startsWith(EXIT_PREFIX) &&
          !RESERVED_NAMES.has(name) &&
          !isInfoNode(name)
      )
  );
}

function getProviderNames(config) {
  const providers = config["proxy-providers"];
  if (!providers || typeof providers !== "object" || Array.isArray(providers)) return [];
  return Object.keys(providers);
}

function createProxyGroup(proxyNames, providerNames) {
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

// 每个地区一个 url-test 组：内联节点直接按名字挑，provider 节点交给 filter 在运行时挑。
// 订阅里没有某个地区时直接跳过，不生成空的组。
function createRegionGroups(proxyNames, providerNames) {
  const regions = [];

  for (const region of REGIONS) {
    const inline = proxyNames.filter((name) => region.re.test(name));
    if (inline.length === 0 && providerNames.length === 0) {
      warn(`[homeport] 未发现${region.label}节点，跳过 ${region.group}`);
      continue;
    }
    if (inline.length === 0) {
      warn(`[homeport] 内联节点里没有${region.label}节点，${region.group} 只能依赖 provider 的 filter`);
    }

    const group = {
      name: region.group,
      type: "url-test",
      icon: region.icon,
      url: "https://www.gstatic.com/generate_204",
      interval: 300,
      tolerance: 50,
      timeout: 3000,
      lazy: true,
    };

    if (inline.length > 0) group.proxies = inline;
    if (providerNames.length > 0) {
      group.use = providerNames;
      group.filter = `(?i)${region.filter}`;
    }

    regions.push({ ...region, groupDef: group });
  }

  return regions;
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
    // blacklist = 只有命中列表的域名不做 fake-ip（国内/私有域名拿真实 IP 直连），
    // 其余境外域名返回 fake-ip，把域名原样交给代理，避免本地 DNS 泄漏与 ECS 污染。
    dns["fake-ip-filter-mode"] = "blacklist";
    // 订阅自带的 filter 通常是 stun/lan 这类，这里补上国内与私有域名：
    // blacklist 模式下这些域名拿真实 IP，其余境外域名用 fake-ip 交给代理解析。
    dns["fake-ip-filter"] = uniqueNames([
      ...(Array.isArray(dns["fake-ip-filter"]) ? dns["fake-ip-filter"] : []),
      ...DEFAULT_FAKE_IP_FILTER,
    ]);
    dns["default-nameserver"] = ensureList(dns["default-nameserver"], CHINA_IP_DNS);
    dns["nameserver"] = ensureList(dns["nameserver"], CHINA_DNS);
    dns["direct-nameserver"] = ensureList(dns["direct-nameserver"], CHINA_IP_DNS);
    dns["proxy-server-nameserver"] = ensureList(dns["proxy-server-nameserver"], CHINA_DNS);
    dns["nameserver-policy"] = {
      ...stripRuleSetPolicy(dns["nameserver-policy"]),
      "geosite:private": "system",
      // AI/Google 走境外 DoH，避免国内 DNS 的 ECS 泄漏把搜索结果定位到国内。
      "geosite:google,jetbrains-ai,category-ai-!cn,category-ai-chat-!cn": FOREIGN_DNS,
    };
    if (dns["proxy-server-nameserver-policy"] && typeof dns["proxy-server-nameserver-policy"] === "object") {
      dns["proxy-server-nameserver-policy"] = stripRuleSetPolicy(dns["proxy-server-nameserver-policy"]);
    }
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

function buildRules(youtubeTarget) {
  return [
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
    // YouTube 走住宅代理会很吃带宽和并发，默认改走机场节点；
    // youtubeTarget 为空时不加这两条，交给下面的 GEOSITE,google 跟随家宽选择。
    ...(YOUTUBE_VIA_AIRPORT && youtubeTarget
      ? [`GEOSITE,youtube,${youtubeTarget}`, `DOMAIN-SUFFIX,googlevideo.com,${youtubeTarget}`]
      : []),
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
}

function main(config, profileName) {
  if (!config || typeof config !== "object") {
    throw new Error("配置对象为空");
  }

  config.proxies = Array.isArray(config.proxies)
    ? config.proxies.filter((proxy) => typeof proxy?.name !== "string" || !proxy.name.startsWith(EXIT_PREFIX))
    : [];
  const proxyNames = getProxyNames(config);
  const providerNames = getProviderNames(config);
  const proxyGroup = createProxyGroup(proxyNames, providerNames);
  const regions = FORCE_RELAY ? [] : createRegionGroups(proxyNames, providerNames);

  // 每个地区一个住宅出口，dialer-proxy 指向该地区的中转组；
  // FORCE_RELAY 或订阅里没有任何美/日/新节点时，只保留一个走 Proxy 的出口。
  const exits = regions.length
    ? regions.map((region) => ({ name: region.exit, ...HOME, "dialer-proxy": region.group }))
    : [
        {
          name: `${EXIT_PREFIX}${FORCE_RELAY ? "固定" : "默认"}`,
          ...HOME,
          "dialer-proxy": FORCE_RELAY || PROXY_GROUP,
        },
      ];

  config.proxies.push(...exits);

  hardenConfig(config);

  config.mode = "rule";
  config["proxy-groups"] = [
    proxyGroup,
    ...regions.map((region) => region.groupDef),
    {
      name: HOME_GROUP,
      type: "select",
      // 最后一个 Proxy 是不走住宅的逃生口：住宅额度用完或全挂时 AI 仍可用。
      proxies: [...exits.map((exit) => exit.name), PROXY_GROUP],
    },
    {
      name: DIRECT_GROUP,
      type: "select",
      proxies: ["DIRECT"],
    },
  ];
  // 规则已整段替换成 GEOSITE/GEOIP，规则集和 sub-rules 一起删掉，
  // 避免订阅残留的 RULE-SET 引用（如 dns.nameserver-policy）让内核加载失败。
  delete config["rule-providers"];
  delete config["sub-rules"];
  // 视频优先走第一个可用地区组；没有地区组就交给 Proxy，避免回落到住宅带宽。
  config.rules = buildRules(YOUTUBE_VIA_AIRPORT ? regions[0]?.group || PROXY_GROUP : null);
  return config;
}
